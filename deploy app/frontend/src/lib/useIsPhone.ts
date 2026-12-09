"use client";

import { useEffect, useState } from "react";

/** The phone layout breakpoint, the same as the `@media (max-width: 760px)` rules in globals.css. */
export const PHONE_QUERY = "(max-width: 760px)";

/** true on a phone-sized screen; false on the server and the first render. */
export function useIsPhone() {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const update = () => setPhone(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return phone;
}
