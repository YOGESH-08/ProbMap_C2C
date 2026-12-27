import { describe, expect, it } from "vitest";
import { isGrounded, readQuestion } from "../src/modules/ask.ts";

const districts = [{ id: 1, name: "Adyar" }, { id: 2, name: "Anna Nagar" }];

describe("reading a question", () => {
  it.each([
    ["What is overdue in Adyar?", { districtId: 1, overdue: true }],
    ["how many garbage reports are open", { category: "garbage", status: "open" }],
    ["Most urgent potholes in annanagar", { category: "pothole", districtId: 2, sort: "priority" }],
    ["Which street lights are not fixed yet?", { category: "street_light", status: "open" }],
    ["latest resolved graffiti", { category: "vandalism", status: "resolved", sort: "newest" }],
    ["broken road signs", { category: "road_sign" }],
  ])("%s", (question, expected) => {
    expect(readQuestion(question, districts).filters).toMatchObject(expected);
  });
  it("sends only the descriptive words to search", () => {
    expect(readQuestion("What is overdue in Adyar?", districts).filters.q).toBeUndefined();
    expect(readQuestion("Show me reports near a school gate", districts).filters.q).toBe("school gate");
  });
});

describe("checking the model's answer", () => {
  const facts = '{"total":5,"reports":[{"number":1,"confirmed_by":6}]}';
  it("accepts cited facts", () => expect(isGrounded("5 reports match; one has 6 confirmations [1].", facts, 1)).toBe(true));
  it("rejects an invented number", () => expect(isGrounded("There are 12 reports [1].", facts, 1)).toBe(false));
  it("rejects a citation that does not exist", () => expect(isGrounded("5 reports match [4].", facts, 1)).toBe(false));
  it("rejects an answer with no citation", () => expect(isGrounded("5 reports match.", facts, 1)).toBe(false));
});
