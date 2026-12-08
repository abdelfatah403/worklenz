import { NextFunction } from "express";
import { createHash, timingSafeEqual } from "crypto";

import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";

const sha256 = (value: string): Buffer => createHash("sha256").update(value).digest();

/**
 * Constant-time comparison. Both sides are hashed first so the buffers always
 * have equal length (timingSafeEqual throws otherwise) and length is not leaked.
 */
const isMatchingKey = (provided: string, expected: string): boolean =>
  timingSafeEqual(sha256(provided), sha256(expected));

/**
 * Server-to-server authentication for the Worklenz Report API (used by the external HR system).
 *
 * - Requires the `x-api-key` header to match WORKLENZ_REPORT_API_KEY.
 * - A valid key grants read access to every team in the instance.
 * - Fails closed: if WORKLENZ_REPORT_API_KEY is not set the endpoints are disabled (503).
 */
export const worklenzReportApiKeyAuth = (
  req: IWorkLenzRequest,
  res: IWorkLenzResponse,
  next: NextFunction
): IWorkLenzResponse | void => {
  const expectedKey = process.env.WORKLENZ_REPORT_API_KEY?.trim();

  if (!expectedKey) {
    return res
      .status(503)
      .send(new ServerResponse(false, null, "Worklenz report API is not configured"));
  }

  const header = req.headers["x-api-key"];
  const providedKey = typeof header === "string" ? header.trim() : "";

  if (!providedKey || !isMatchingKey(providedKey, expectedKey)) {
    return res.status(401).send(new ServerResponse(false, null, "Invalid or missing API key"));
  }

  req.reportScope = { allTeams: true };
  return next();
};
