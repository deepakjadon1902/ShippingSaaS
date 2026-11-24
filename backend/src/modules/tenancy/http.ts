import type { Response } from "express";
import { z } from "zod";
import { authenticatedSession } from "../../middleware/auth-boundary.js";

export const id = z.uuid().transform((value) => value.toLowerCase());
export const empty = z.strictObject({});
export const pagination = z.strictObject({ cursor: id.optional(), limit: z.coerce.number().int().min(1).max(100).default(25) });

export function actor(res: Response) {
  const { id, userId } = authenticatedSession(res);
  return { id, userId, requestId: String(res.getHeader("X-Request-ID")) };
}
