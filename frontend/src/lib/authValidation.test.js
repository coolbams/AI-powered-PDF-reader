import test from "node:test"
import assert from "node:assert/strict"

import {
    MAX_DISPLAY_NAME_LENGTH,
    MIN_PASSWORD_LENGTH,
    getUserDisplayName,
    hasEmailPasswordProvider,
    validateDisplayName,
    validateEmail,
    validateNewPassword,
} from "./authValidation.js"

test("validateEmail trims valid addresses and rejects empty or malformed input", () => {
    assert.deepEqual(validateEmail("  alice@example.com  "), {
        valid: true,
        value: "alice@example.com",
        error: "",
    })
    assert.equal(validateEmail("   ").valid, false)
    assert.equal(validateEmail("not-an-email").valid, false)
    assert.equal(validateEmail("alice@").valid, false)
    assert.equal(validateEmail(null).valid, false)
})

test("validateDisplayName trims input and enforces maximum length", () => {
    assert.deepEqual(validateDisplayName("  Jane Doe  "), {
        valid: true,
        value: "Jane Doe",
        error: "",
    })
    assert.deepEqual(validateDisplayName("   "), {
        valid: true,
        value: "",
        error: "",
    })
    const maxAllowed = "a".repeat(MAX_DISPLAY_NAME_LENGTH)
    assert.equal(validateDisplayName(maxAllowed).valid, true)
    assert.equal(validateDisplayName(`${maxAllowed}x`).valid, false)
})

test("validateNewPassword enforces minimum length and matching confirmation", () => {
    assert.equal(validateNewPassword("a".repeat(MIN_PASSWORD_LENGTH - 1), "a".repeat(MIN_PASSWORD_LENGTH - 1)).valid, false)
    assert.equal(validateNewPassword("secret123", "secret124").valid, false)
    assert.deepEqual(validateNewPassword("secret123", "secret123"), {
        valid: true,
        error: "",
    })
})

test("getUserDisplayName prefers display_name, then full_name/name, then email, then Account", () => {
    assert.equal(
        getUserDisplayName({
            email: "alice@example.com",
            user_metadata: { display_name: "  Alice D ", full_name: "Alice Doe" },
        }),
        "Alice D"
    )
    assert.equal(
        getUserDisplayName({
            email: "alice@example.com",
            user_metadata: { display_name: "   ", full_name: "Alice Doe" },
        }),
        "Alice Doe"
    )
    assert.equal(
        getUserDisplayName({
            email: "alice@example.com",
            user_metadata: { name: "Alice" },
        }),
        "Alice"
    )
    assert.equal(getUserDisplayName({ email: "alice@example.com" }), "alice@example.com")
    assert.equal(getUserDisplayName(null), "Account")
})

test("hasEmailPasswordProvider detects email provider in identities or app_metadata", () => {
    assert.equal(hasEmailPasswordProvider({ identities: [{ provider: "email" }] }), true)
    assert.equal(hasEmailPasswordProvider({ app_metadata: { providers: ["google", "email"] } }), true)
    assert.equal(hasEmailPasswordProvider({ identities: [{ provider: "google" }], app_metadata: { providers: ["google"] } }), false)
    assert.equal(hasEmailPasswordProvider(null), false)
})
