export const AUTH_SESSION_COOKIE = "authSess:beancount.io";

export function hasAuthSessionCookie(header: string | null): boolean {
  return (
    header?.split(";").some((cookie) => {
      const equals = cookie.indexOf("=");
      return (
        equals >= 0 && cookie.slice(0, equals).trim() === AUTH_SESSION_COOKIE
      );
    }) ?? false
  );
}
