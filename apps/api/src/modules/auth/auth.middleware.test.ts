import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "../../app.js";

describe("protected API routes", () => {
  it("rejects event discovery when the request has no bearer token", async () => {
    const response = await request(app).get("/api/events");

    expect(response.status).toBe(401);
    expect(response.body.error).toMatch(/bearer token/i);
  });
});
