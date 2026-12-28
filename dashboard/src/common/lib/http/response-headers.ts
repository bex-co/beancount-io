/** Whether a response is a page, rather than data, a file or a bare redirect. */
export function isHtmlResponse(response: Response): boolean {
  return (
    response.headers.get("Content-Type")?.toLowerCase().includes("text/html") ??
    false
  );
}

/** The response with these headers set. */
export function withHeaders(
  response: Response,
  values: Record<string, string>,
): Response {
  try {
    for (const [name, value] of Object.entries(values)) {
      response.headers.set(name, value);
    }
    return response;
  } catch {
    // Some responses (redirects built by the platform) have immutable headers.
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(values)) {
      headers.set(name, value);
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
}
