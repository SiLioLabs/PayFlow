import { render, act } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

// 👇 Mock Stellar BEFORE importing App
vi.mock("../stellar");

import App from "../App";

describe("App", () => {
  it("renders without crashing", async () => {
    await act(async () => {
      render(
        <MemoryRouter initialEntries={["/"]}>
          <App />
        </MemoryRouter>
      );
    });
    expect(document.body).toBeTruthy();
  });
});