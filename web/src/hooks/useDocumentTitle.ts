import { useEffect } from "react";

const APP_NAME = "Krikbuzz Live";

/** Sets the browser tab title per page, so tabs and screen readers name the page. */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = `${title} | ${APP_NAME}`;
  }, [title]);
}
