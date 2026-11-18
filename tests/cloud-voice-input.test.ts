import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CloudVoiceInput } from "../src/components/dashboard/cloud-voice-input";

it("keeps browser dictation accessible when audio recording is unavailable", () => {
  const html = renderToStaticMarkup(createElement(CloudVoiceInput, {
    disabled: false, onTranscript: () => {}, onBrowserVoice: () => {},
  }));
  const trigger = html.match(/<button[^>]*>/)?.[0];
  expect(trigger).toBeDefined();
  expect(trigger).not.toContain("disabled");
  expect(trigger).toContain('aria-label="Start browser dictation"');
});

it("disables voice when neither recording nor browser dictation is available", () => {
  const html = renderToStaticMarkup(createElement(CloudVoiceInput, {
    disabled: false, onTranscript: () => {},
  }));
  expect(html.match(/<button[^>]*>/)?.[0]).toContain("disabled");
});

it("keeps a named typing fallback and explicit cancellation in the voice dialog", () => {
  const html = renderToStaticMarkup(createElement(CloudVoiceInput, { disabled: false, onTranscript: () => {} }));
  expect(html).toContain("Type instead");
  expect(html).toMatch(/<button[^>]*>Cancel<\/button>/);
  expect(html).toContain("Ready to record");
});
