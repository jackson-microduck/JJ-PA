import crypto from "node:crypto";

const SAFE = /^[A-Za-z0-9_\-]+$/;

export function nowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function newId(prefix = "") {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
  return `${prefix}${stamp}-${crypto.randomBytes(4).toString("hex")}`;
}

export function safeId(value) {
  if (!value || !SAFE.test(value)) {
    const err = new Error("Invalid identifier");
    err.code = "EINVAL";
    throw err;
  }
  return value;
}

export function isSafeId(value) {
  return Boolean(value && SAFE.test(value));
}
