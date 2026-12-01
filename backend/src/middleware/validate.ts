import { z } from "zod";
import { badRequest } from "../lib/errors.ts";

/** Parse untrusted input with a Zod schema; throws a 400 HttpError on failure. */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw badRequest(
      "Noto'g'ri ma'lumot",
      result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    );
  }
  return result.data;
}

/** Positive integer route param, e.g. parse(idParam, req.params.id). */
export const idParam = z.coerce.number().int().positive();
