import { Request, Response, NextFunction } from "express";
import { verifyToken } from "../lib/jwt";
import { isTokenRevoked } from "../lib/revokedTokens";

export interface AuthRequest extends Request {
  userId?: number;
  sessionToken?: string;
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const token = req.headers.authorization?.replace("Bearer ", "");
  if (!token) {
    res.status(401).json({ error: "Требуется авторизация" });
    return;
  }
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: "Недействительный токен" });
    return;
  }
  // Check if this token was explicitly revoked (session terminated remotely)
  if (isTokenRevoked(token)) {
    res.status(401).json({ error: "SESSION_REVOKED" });
    return;
  }
  req.userId = payload.userId as number;
  req.sessionToken = token;
  next();
}

export function getAuthUserId(req: Request): number | null {
  const token = req.headers.authorization?.replace("Bearer ", "");
  if (!token) return null;
  const payload = verifyToken(token);
  return (payload?.userId as number) ?? null;
}
