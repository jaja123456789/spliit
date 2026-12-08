import { ZodIssueCode, z } from 'zod'

const interpretEnvVarAsBool = (val: unknown): boolean => {
  if (typeof val !== 'string') return false
  return ['true', 'yes', '1', 'on'].includes(val.toLowerCase())
}

const envSchema = z
  .object({
    POSTGRES_URL_NON_POOLING: z.string().url(),
    POSTGRES_PRISMA_URL: z.string().url(),
    NEXT_PUBLIC_BASE_URL: z
      .string()
      .optional()
      .default(
        process.env.VERCEL_URL
          ? `https://${process.env.VERCEL_URL}`
          : 'http://localhost:3000',
      ),
    NEXT_PUBLIC_BASE_PATH: z
      .string()
      .optional()
      .default('/___SPLIIT_BASE_PATH_PLACEHOLDER___'),
    NEXT_PUBLIC_ENABLE_EXPENSE_DOCUMENTS: z.preprocess(
      interpretEnvVarAsBool,
      z.boolean().default(false),
    ),
    NEXT_PUBLIC_DEFAULT_CURRENCY_CODE: z.string().optional(),
    S3_UPLOAD_KEY: z.string().optional(),
    S3_UPLOAD_SECRET: z.string().optional(),
    S3_UPLOAD_BUCKET: z.string().optional(),
    S3_UPLOAD_REGION: z.string().optional(),
    S3_UPLOAD_ENDPOINT: z.string().optional(),
    NEXT_PUBLIC_ENABLE_RECEIPT_EXTRACT: z.preprocess(
      interpretEnvVarAsBool,
      z.boolean().default(false),
    ),
    NEXT_PUBLIC_ENABLE_CATEGORY_EXTRACT: z.preprocess(
      interpretEnvVarAsBool,
      z.boolean().default(false),
    ),
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_RECEIPT_MODEL: z
      .enum(['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite'])
      .optional()
      .default('gemini-3.5-flash-lite'),
    // Guessing a category from a title is a classification, so the fast model, not a better one.
    GEMINI_CATEGORY_MODEL: z
      .enum(['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite'])
      .optional()
      .default('gemini-3.5-flash-lite'),
    OPENROUTER_API_KEY: z.string().optional(),
    OPENROUTER_CATEGORY_MODEL: z.string().optional().default('openrouter/free'),
    OPENROUTER_RECEIPT_MODEL: z.string().optional().default('openrouter/free'),
  })
  .superRefine((env, ctx) => {
    if (
      env.NEXT_PUBLIC_ENABLE_EXPENSE_DOCUMENTS &&
      // S3_UPLOAD_ENDPOINT is fully optional as it will only be used for providers other than AWS
      (!env.S3_UPLOAD_BUCKET ||
        !env.S3_UPLOAD_KEY ||
        !env.S3_UPLOAD_REGION ||
        !env.S3_UPLOAD_SECRET)
    ) {
      ctx.addIssue({
        code: ZodIssueCode.custom,
        message:
          'If NEXT_PUBLIC_ENABLE_EXPENSE_DOCUMENTS is specified, then S3_* must be specified too',
      })
    }
    if (
      env.NEXT_PUBLIC_ENABLE_RECEIPT_EXTRACT &&
      (!env.GEMINI_API_KEY || !env.OPENROUTER_API_KEY)
    ) {
      ctx.addIssue({
        code: ZodIssueCode.custom,
        message:
          'If NEXT_PUBLIC_ENABLE_RECEIPT_EXTRACT is specified, then GEMINI_API_KEY and OPENROUTER_API_KEY must be specified',
      })
    }
    // Gemini answers first and OpenRouter when it cannot, so either key is enough on its own.
    if (
      env.NEXT_PUBLIC_ENABLE_CATEGORY_EXTRACT &&
      !env.GEMINI_API_KEY &&
      !env.OPENROUTER_API_KEY
    ) {
      ctx.addIssue({
        code: ZodIssueCode.custom,
        message:
          'If NEXT_PUBLIC_ENABLE_CATEGORY_EXTRACT is specified, then GEMINI_API_KEY or OPENROUTER_API_KEY must be specified',
      })
    }
  })

export const env =
  typeof window === 'undefined'
    ? envSchema.parse(process.env)
    : ({} as z.infer<typeof envSchema>)
