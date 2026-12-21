// Thin re-export of the canonical service mocks so that tests importing from
// `stellar` resolve to the exact same mock instances as tests importing from
// `services/*`. No mock surface is defined here.
export * from "../../services/__mocks__/rpc";
export * from "../../services/__mocks__/builders";
export * from "../../services/__mocks__/reads";
