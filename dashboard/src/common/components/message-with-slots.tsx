import { Fragment, type ReactNode } from "react";

/** Places React elements at the named placeholders in a translated message. */
export function MessageWithSlots({
  message,
  slots,
}: {
  message: string;
  slots: Record<string, ReactNode>;
}) {
  return message
    .split(/(\{[a-zA-Z][a-zA-Z0-9]*\})/u)
    .map((part, index) => (
      <Fragment key={index}>
        {Object.hasOwn(slots, part) ? slots[part] : part}
      </Fragment>
    ));
}
