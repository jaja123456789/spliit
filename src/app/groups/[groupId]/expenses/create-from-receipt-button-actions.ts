'use server'
import { getCategories } from '@/lib/api'
import { getCurrency } from '@/lib/currency'
import { env } from '@/lib/env'
import { expandReceiptItems } from '@/lib/receipt-items'
import { formatCategoryForAIPrompt } from '@/lib/utils'
import OpenAI from 'openai'
import { z } from 'zod'
import { zodToJsonSchema } from 'zod-to-json-schema'

type ReceiptImage = { base64: string; mimeType: string }

type GeminiGenerateContentResponse = {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string
      }>
    }
  }>
}

class GeminiHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Gemini returned HTTP ${status}`)
  }
}

const receiptItemSchema = z.object({
  name: z.string().optional().describe('Name of the item'),
  quantity: z
    .number()
    .optional()
    .describe('Quantity of the item (default 1 if not shown)'),
  unitPrice: z
    .number()
    .nullish()
    .describe('Unit price of a single item before multiplying by quantity'),
  price: z
    .number()
    .describe(
      'Total price for this line (unitPrice * quantity). If only one price is shown, use it here.',
    ),
})

const receiptSchema = z.object({
  amount: z
    .number()
    .nullish()
    .describe('Total amount of the receipt, or null when no total is visible'),
  date: z
    .string()
    .optional()
    .describe('Date of the expense in YYYY-MM-DD format'),
  title: z.string().optional().describe('The merchant name or a brief title'),
  categoryId: z
    .number()
    .optional()
    .describe('The ID of the category from the provided list'),
  currency: z.string().optional().describe('The currency code (e.g. USD, EUR)'),
  items: z
    .array(receiptItemSchema)
    .optional()
    .describe('List of individual items purchased'),
})

const receiptJsonSchema = zodToJsonSchema(receiptSchema, {
  $refStrategy: 'none',
})

export async function extractExpenseInformationFromImage(
  images: ReceiptImage[],
) {
  'use server'

  if (!env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not defined')
  }
  if (!env.OPENROUTER_API_KEY) {
    throw new Error('OPENROUTER_API_KEY is not defined')
  }

  const categories = await getCategories()
  const categoriesList = categories
    .map((c) => formatCategoryForAIPrompt(c))
    .join(', ')

  const prompt = `
      You are a receipt parser. Carefully analyze the receipt image(s) and extract structured data.

      The images may represent:
      1. A complete receipt (possibly split across multiple photos - treat them as one receipt).
      2. A PARTIAL receipt (only some items visible, no total shown).

      ## Instructions

      ### Total Amount
      - Look for a line explicitly labeled "Total", "Grand Total", "Amount Due", or similar.
      - If this is a partial receipt or no total line is visible, return null. Do NOT sum up items to guess the total.

      ### Items
      Extract EVERY line item visible. For each item:
      - **name**: the product/item name as written on the receipt.
      - **quantity**: the number of units. Look for patterns like "2x", "Qty: 3", or a quantity column. Default to 1 if not shown.
      - **unitPrice**: the per-unit price, if shown separately (e.g., "2 x $3.50").
      - **price**: the TOTAL price for that line (unitPrice * quantity). If only one price is shown for the line, use it as-is.

      Examples:
      - "2x Coffee    $7.00"  -> name: "Coffee", quantity: 2, unitPrice: 3.50, price: 7.00
      - "Orange Juice $4.50"  -> name: "Orange Juice", quantity: 1, price: 4.50
      - "Burger  3  $12.00"   -> name: "Burger", quantity: 3, unitPrice: 4.00, price: 12.00

      Do NOT collapse multiple identical items into one - keep each line as-is from the receipt.
      Do NOT skip items even if they look like discounts, taxes, or fees (unless they are the Total line). A Subtotal line is not an item: it repeats the lines above it, so leave it out.

      ### Other Fields
      - Date: format as YYYY-MM-DD. If not found, omit.
      - Merchant name: the store/restaurant name, usually at the top.
      - Currency: ISO 4217 code (e.g. USD, EUR, GBP). Prefer a code printed on the receipt. Otherwise infer it from the symbol together with the language, address, and tax labels — "$" alone is ambiguous (USD, CAD, AUD, SGD, HKD, MXN…), so use the rest of the receipt to pick. Omit the field when you cannot tell.
      - Category: pick the best matching ID from this list: ${categoriesList}. If unsure, use 0.
    `

  try {
    return normalizeResponse(
      parseReceiptJson(await extractWithGemini(images, prompt)),
    )
  } catch (error) {
    if (isGeminiUnavailable(error)) {
      console.warn(
        `Gemini receipt extraction is unavailable (${describeGeminiFailure(
          error,
        )}); falling back to OpenRouter.`,
      )

      try {
        return normalizeResponse(
          parseReceiptJson(await extractWithOpenRouter(images, prompt)),
        )
      } catch (fallbackError) {
        console.error(
          'Error processing receipt with OpenRouter fallback:',
          fallbackError,
        )
        throw new Error('Failed to extract information from receipt')
      }
    }

    console.error('Error processing receipt with Gemini:', error)
    throw new Error('Failed to extract information from receipt')
  }
}

async function extractWithGemini(images: ReceiptImage[], prompt: string) {
  const model = env.GEMINI_RECEIPT_MODEL
  const generationConfig = {
    // Greedy decoding. Reading a receipt has one right answer, so there is nothing for sampling to
    // explore: at 0.2 the same photo came back with different line splits, different merchant
    // spellings and occasionally a different total on consecutive runs, which is indistinguishable
    // from the extractor being unreliable. Determinism is not guaranteed across a provider's own
    // serving changes, but the deliberate randomness is ours to remove.
    temperature: 0.05,
    // Same reason: pin the tie-breaks the sampler would otherwise make freely.
    topP: 1,
    topK: 1,
    seed: 7,
    maxOutputTokens: 8192,
    responseMimeType: 'application/json',
    responseJsonSchema: receiptJsonSchema,
    ...(model.startsWith('gemini-3.')
      ? { thinkingConfig: { thinkingLevel: 'LOW' } }
      : {}),
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': env.GEMINI_API_KEY ?? '',
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              ...images.map((image) => ({
                inline_data: {
                  mime_type: image.mimeType,
                  data: image.base64,
                },
              })),
            ],
          },
        ],
        generationConfig,
      }),
    },
  )

  if (!response.ok) {
    throw new GeminiHttpError(response.status, await response.text())
  }

  const data = (await response.json()) as GeminiGenerateContentResponse
  const rawContent = data.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? '')
    .join('')
    .trim()

  if (!rawContent) {
    throw new Error('No content received from Gemini.')
  }

  return rawContent
}

async function extractWithOpenRouter(images: ReceiptImage[], prompt: string) {
  const openai = new OpenAI({
    baseURL: 'https://openrouter.ai/api/v1',
    apiKey: env.OPENROUTER_API_KEY,
    // The platform's fetch, looked up when called. Left to itself this SDK version brings its own
    // HTTP client on Node, which the e2e preload cannot see — so a test reaching this fallback
    // went to the real openrouter.ai while the stub believed it was blocking it.
    fetch: (url, init) => globalThis.fetch(url as string, init as RequestInit),
  })

  const openAIPrompt = `${prompt} \n\nRespond strictly in valid JSON format matching this schema: ${JSON.stringify(
    receiptJsonSchema,
  )}`

  const contentParts: any[] = [{ type: 'text', text: openAIPrompt }]

  images.forEach((img) => {
    contentParts.push({
      type: 'image_url',
      image_url: {
        url: `data:${img.mimeType};base64,${img.base64}`,
      },
    })
  })

  const completion = await openai.chat.completions.create({
    model: env.OPENROUTER_RECEIPT_MODEL,
    messages: [{ role: 'user', content: contentParts }],
    // As for Gemini: one right answer, so no reason to sample for variety. `seed` is honoured by
    // some OpenRouter upstreams and ignored by others; it costs nothing where it is ignored.
    temperature: 0,
    top_p: 1,
    seed: 7,
  })

  const rawContent = completion.choices[0]?.message?.content
  if (!rawContent) {
    throw new Error(
      'No content received from OpenRouter. The model may have timed out or blocked the request.',
    )
  }

  return rawContent
}

/**
 * Gemini could not answer now, as opposed to refusing the request: out of quota (429), busy or
 * failing on its side (5xx — "This model is currently experiencing high demand" is a 503), or not
 * reached at all. OpenRouter is asked instead. A request Gemini refuses — a bad key, an image it
 * will not take — fails as it is: OpenRouter would not fix it, and the error says what is wrong.
 */
function isGeminiUnavailable(error: unknown) {
  if (error instanceof GeminiHttpError) {
    return error.status === 429 || error.status >= 500
  }
  // What `fetch` throws when the request never got an answer: no network, DNS, a reset.
  return error instanceof TypeError
}

function describeGeminiFailure(error: unknown) {
  return error instanceof GeminiHttpError ? `HTTP ${error.status}` : 'no answer'
}

function parseReceiptJson(rawContent: string) {
  let cleanedContent = rawContent
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim()

  const jsonMatch = cleanedContent.match(/\{[\s\S]*\}/)
  cleanedContent = jsonMatch ? jsonMatch[0] : cleanedContent

  return receiptSchema.parse(JSON.parse(cleanedContent))
}

function normalizeResponse(data: z.infer<typeof receiptSchema>) {
  // In the receipt's own currency: its decimals are the ones its prices can be split into.
  const expandedItems = expandReceiptItems(
    data?.items || [],
    getCurrency(data?.currency),
  )

  return {
    amount: data?.amount ?? undefined,
    categoryId: data?.categoryId,
    date: data?.date,
    title: data?.title,
    currency: data?.currency,
    items: expandedItems,
  }
}

export type ReceiptExtractedInfo = Awaited<
  ReturnType<typeof extractExpenseInformationFromImage>
>
