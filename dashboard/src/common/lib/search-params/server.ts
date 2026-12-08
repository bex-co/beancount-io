import { getRequest } from "@tanstack/react-start/server";

export function getSearchParamOnServer(key: string): string | null {
  const request = getRequest();
  return new URL(request.url).searchParams.get(key);
}
