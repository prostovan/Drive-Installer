import jwt from "jsonwebtoken";

const JWT_SECRET = process.env["JWT_SECRET"] || "connect-messenger-secret-2024";

export function signToken(payload: Record<string, unknown>, expiresIn: string = "30d"): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn } as any);
}

export function verifyToken(token: string): Record<string, unknown> | null {
  try {
    return jwt.verify(token, JWT_SECRET) as Record<string, unknown>;
  } catch {
    return null;
  }
}
