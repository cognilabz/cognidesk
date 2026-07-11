// @vitest-environment happy-dom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PrivacyConsentDialog } from "./privacy-consent-dialog";

describe("PrivacyConsentDialog", () => {
  it("focuses and traps its consent controls", async () => {
    const user = userEvent.setup();
    render(<PrivacyConsentDialog onChoose={vi.fn()} />);
    const consent = screen.getByRole("button", { name: "Consent" });
    const no = screen.getByRole("button", { name: "No" });
    expect(document.activeElement).toBe(consent);

    await user.tab();
    expect(document.activeElement).toBe(no);
    await user.tab();
    expect(document.activeElement).toBe(consent);
  });

  it("uses the privacy-safe choice on Escape", async () => {
    const onChoose = vi.fn();
    const user = userEvent.setup();
    render(<PrivacyConsentDialog onChoose={onChoose} />);
    await user.keyboard("{Escape}");
    expect(onChoose).toHaveBeenCalledWith("no");
  });
});
