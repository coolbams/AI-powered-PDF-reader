export const MIN_PASSWORD_LENGTH = 8
export const MAX_DISPLAY_NAME_LENGTH = 80

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function validateEmail(email) {
    const value = typeof email === "string" ? email.trim() : ""
    if (!value) {
        return { valid: false, value, error: "Email address is required." }
    }
    if (!EMAIL_PATTERN.test(value)) {
        return { valid: false, value, error: "Enter a valid email address." }
    }
    return { valid: true, value, error: "" }
}

export function validateDisplayName(name) {
    const value = typeof name === "string" ? name.trim() : ""
    if (value.length > MAX_DISPLAY_NAME_LENGTH) {
        return {
            valid: false,
            value,
            error: `Display name must be ${MAX_DISPLAY_NAME_LENGTH} characters or fewer.`,
        }
    }
    return { valid: true, value, error: "" }
}

export function validateNewPassword(password, confirmPassword) {
    if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
        return {
            valid: false,
            error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
        }
    }
    if (password !== confirmPassword) {
        return { valid: false, error: "Passwords do not match." }
    }
    return { valid: true, error: "" }
}

export function getUserDisplayName(user) {
    const candidates = [
        user?.user_metadata?.display_name,
        user?.user_metadata?.full_name,
        user?.user_metadata?.name,
        user?.email,
    ]
    for (const candidate of candidates) {
        if (typeof candidate === "string") {
            const trimmed = candidate.trim()
            if (trimmed) return trimmed
        }
    }
    return "Account"
}

export function hasEmailPasswordProvider(user) {
    if (Array.isArray(user?.identities) && user.identities.some((id) => id?.provider === "email")) {
        return true
    }
    if (Array.isArray(user?.app_metadata?.providers) && user.app_metadata.providers.includes("email")) {
        return true
    }
    return false
}
