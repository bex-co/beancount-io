function origin(name: string, fallback: string): string {
  return (process.env[name] || fallback).replace(/\/+$/, "");
}

export const env = {
  baseUrl: origin("BASE_URL", "http://localhost:5173"),
  apiUrl: origin("API_URL", "http://localhost:4104"),
  /** Read when a test needs it, so `--list` works without one. */
  get adminToken(): string {
    const token = process.env.ADMIN_TOKEN;
    if (!token) {
      throw new Error("Set ADMIN_TOKEN to the stack's own (see README.md).");
    }
    return token;
  },
};
