// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DamageEmailSendControls } from "@/components/vessel/damage-email-send-controls";
import { beginSend, endSend } from "@/lib/email/send-lock";

afterEach(cleanup);

describe("damage email send controls", () => {
  it("ignores a repeated click while the first send is still running", async () => {
    const user = userEvent.setup();
    let release: (() => void) | undefined;
    const onSend = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );

    render(
      <DamageEmailSendControls
        wording=""
        onWordingChange={() => undefined}
        status={null}
        statusKind="info"
        isSending={false}
        isDrafting={false}
        alreadySent={false}
        onDraft={() => undefined}
        onSend={onSend}
      />,
    );

    const button = screen.getByRole("button", { name: "Send Damage Email" });
    await user.click(button);
    await user.click(button);
    expect(onSend).toHaveBeenCalledTimes(1);
    release?.();
  });

  it("shows success and error feedback as different states", () => {
    const { rerender } = render(
      <DamageEmailSendControls
        wording=""
        onWordingChange={() => undefined}
        status="Damage report email sent."
        statusKind="success"
        isSending={false}
        isDrafting={false}
        alreadySent
        onDraft={() => undefined}
        onSend={() => undefined}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Damage report email sent.");
    expect(screen.getByRole("status")).toHaveClass("text-emerald-100");
    expect(screen.getByText("Delivery: Sent")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resend Damage Email" })).toBeDisabled();

    rerender(
      <DamageEmailSendControls
        wording=""
        onWordingChange={() => undefined}
        status="Gmail rejected the message. The email was not sent."
        statusKind="error"
        isSending={false}
        isDrafting={false}
        alreadySent={false}
        onDraft={() => undefined}
        onSend={() => undefined}
      />,
    );

    expect(screen.getByRole("status")).toHaveClass("text-rose-100");
    expect(screen.getByText("Delivery: Not sent")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send Damage Email" })).toBeEnabled();
  });

  it("requires an explicit confirmation before a sent report can be resent", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(
      <DamageEmailSendControls
        wording=""
        onWordingChange={() => undefined}
        status={null}
        statusKind="info"
        isSending={false}
        isDrafting={false}
        alreadySent
        deliveryState="sent"
        onDraft={() => undefined}
        onSend={onSend}
      />,
    );

    const resend = screen.getByRole("button", { name: "Resend Damage Email" });
    expect(resend).toBeDisabled();
    expect(onSend).not.toHaveBeenCalled();

    await user.click(screen.getByRole("checkbox", { name: "I confirm this damage report should be sent again." }));
    expect(resend).toBeEnabled();
    await user.click(resend);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("requires a separate acknowledgement when delivery is unknown", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(
      <DamageEmailSendControls
        wording=""
        onWordingChange={() => undefined}
        status={null}
        statusKind="info"
        isSending={false}
        isDrafting={false}
        alreadySent={false}
        deliveryState="unknown"
        onDraft={() => undefined}
        onSend={onSend}
      />,
    );

    expect(screen.getByText("Delivery: Unknown / pending confirmation")).toBeInTheDocument();
    expect(screen.getByText("Automatic delivery may already have occurred. Investigate before sending again.")).toBeInTheDocument();
    const send = screen.getByRole("button", { name: "Send Damage Email" });
    expect(send).toBeDisabled();
    expect(onSend).not.toHaveBeenCalled();

    await user.click(screen.getByRole("checkbox", { name: "I have investigated and still want to send this report." }));
    expect(send).toBeEnabled();
    await user.click(send);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("lets a failed delivery be sent without the uncertain acknowledgement", () => {
    render(
      <DamageEmailSendControls
        wording=""
        onWordingChange={() => undefined}
        status={null}
        statusKind="info"
        isSending={false}
        isDrafting={false}
        alreadySent={false}
        deliveryState="failed"
        onDraft={() => undefined}
        onSend={() => undefined}
      />,
    );

    expect(screen.getByText("Delivery: Failed")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send Damage Email" })).toBeEnabled();
  });

  it("keeps the send button disabled while a send is marked in progress", () => {
    function Harness() {
      const [status, setStatus] = useState<string | null>(null);
      return (
        <DamageEmailSendControls
          wording=""
          onWordingChange={() => undefined}
          status={status}
          statusKind="success"
          isSending
          isDrafting={false}
          alreadySent={false}
          onDraft={() => undefined}
          onSend={() => setStatus("Damage report email sent.")}
        />
      );
    }

    render(<Harness />);
    expect(screen.getByRole("button", { name: "Sending..." })).toBeDisabled();
    expect(screen.queryByText("Damage report email sent.")).not.toBeInTheDocument();
  });
});

describe("send lock", () => {
  it("allows only one active send until the lock is released", () => {
    const lock = { current: false };
    expect(beginSend(lock)).toBe(true);
    expect(beginSend(lock)).toBe(false);
    endSend(lock);
    expect(beginSend(lock)).toBe(true);
  });
});
