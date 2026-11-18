import { describe, expect, it } from "vitest";
import { pinStrictSslMode } from "../src/db/connection";

describe("database SSL mode", () => {
  it.each(["require", "prefer", "verify-ca"])("pins sslmode=%s to the strict verify-full it already behaves as", (mode) => {
    expect(pinStrictSslMode(`postgresql://u:p@db.example.com/app?sslmode=${mode}&channel_binding=require`)).toBe("postgresql://u:p@db.example.com/app?sslmode=verify-full&channel_binding=require");
  });
  it("leaves other URLs unchanged", () => {
    for (const url of ["postgresql://u:p@localhost/app", "postgresql://u:p@db.example.com/app?sslmode=disable", "postgresql://u:p@h/app?sslmode=require&uselibpqcompat=true"]) expect(pinStrictSslMode(url)).toBe(url);
  });
});
