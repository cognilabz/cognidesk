import { useEffect, useRef, type KeyboardEvent } from "react";
import type { FlightPrivacyConsent } from "./privacy";

export function PrivacyConsentDialog(props: { onChoose: (consent: FlightPrivacyConsent) => void }) {
  const dialogRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.querySelector<HTMLElement>("button")?.focus();
    return () => previouslyFocused?.focus();
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      props.onChoose("no");
      return;
    }
    if (event.key !== "Tab") return;
    const controls = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])") ?? [])
      .filter((element) => !element.hasAttribute("disabled"));
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  return (
    <div className="demo-consent-overlay">
      <section className="demo-consent-dialog" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="demo-consent-title" aria-describedby="demo-consent-detail" onKeyDown={handleKeyDown}>
        <span>GDPR</span>
        <strong id="demo-consent-title">Consent for local demo traces?</strong>
        <p id="demo-consent-detail">Consent keeps full message content in this browser's local demo session. No starts sessions with message content hidden and demo masks applied.</p>
        <div className="demo-consent-actions">
          <button type="button" className="demo-consent-primary" onClick={() => props.onChoose("consent")}>Consent</button>
          <button type="button" onClick={() => props.onChoose("no")}>No</button>
        </div>
      </section>
    </div>
  );
}
