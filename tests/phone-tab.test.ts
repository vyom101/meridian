import { expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PhoneTab, PhoneTabContext } from "../src/components/dashboard/phone-tab";

const render = (active: string | null) => renderToStaticMarkup(h(PhoneTabContext.Provider, { value: active },
  h(PhoneTab, { tab: "overview", children: h("p", null, "Brief") }),
  h(PhoneTab, { tab: ["applications", "students"], children: h("p", null, "Pipeline") })));

it("marks only the other tabs' sections hidden on a phone", () => {
  const html = render("students");
  expect(html).toContain('<div class="phone-tab" data-tab="overview" data-hidden="true"><p>Brief</p></div>');
  expect(html).toContain('<div class="phone-tab" data-tab="applications students"><p>Pipeline</p></div>');
});

it("hides nothing outside a tabbed dashboard (for example an application's own page)", () => {
  expect(render(null)).not.toContain("data-hidden");
});
