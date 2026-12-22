import {z} from 'zod';

/** @see https://docs.alpaca.markets/reference/news-3 */
export const NewsArticleSchema = z.looseObject({
  author: z.string(),
  content: z.string().optional(),
  created_at: z.string(),
  headline: z.string(),
  id: z.number(),
  source: z.string(),
  summary: z.string(),
  symbols: z.array(z.string()),
  updated_at: z.string(),
  /** Null when the article carries no link of its own, which the endpoint's schema allows. */
  url: z.string().nullable(),
});

export type AlpacaNewsArticle = z.infer<typeof NewsArticleSchema>;

export const NewsResponseSchema = z.looseObject({
  news: z.array(NewsArticleSchema),
  next_page_token: z.string().nullable(),
});

export type AlpacaNewsResponse = z.infer<typeof NewsResponseSchema>;
