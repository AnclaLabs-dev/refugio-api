import { vi } from "vitest";

export interface SentEmail {
  to: string;
  subject: string;
  html: string;
}

export const sesSend = vi.fn();

export function resetSesMock() {
  sesSend.mockReset();
  sesSend.mockResolvedValue({ MessageId: "test-message" });
}

function commandInputs() {
  return sesSend.mock.calls.map(([command]) => command.input);
}

export function sentEmails(): SentEmail[] {
  return commandInputs()
    .filter((input) => input.Destination)
    .map((input) => ({
      to: input.Destination.ToAddresses[0],
      subject: input.Message.Subject.Data,
      html: input.Message.Body.Html.Data,
    }));
}

export function verificationRequests(): string[] {
  return commandInputs()
    .filter((input) => input.EmailAddress)
    .map((input) => input.EmailAddress);
}
