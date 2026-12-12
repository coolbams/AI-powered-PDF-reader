import { useState } from "react"
import { Dialog } from "@base-ui/react/dialog"
import { AlertDialog } from "@base-ui/react/alert-dialog"
import { AlertCircle, CheckCircle2, Eye, EyeOff, KeyRound, Trash2, User, X } from "lucide-react"
import { authFetch, readErrorDetail, supabase } from "../lib/supabase"
import {
    hasEmailPasswordProvider,
    validateDisplayName,
    validateNewPassword,
} from "../lib/authValidation"

function AccountSettingsBody({ user, onAccountDeleted }) {
    const [displayName, setDisplayName] = useState(() => user?.user_metadata?.display_name ?? "")
    const [savingName, setSavingName] = useState(false)
    const [nameError, setNameError] = useState("")
    const [nameSuccess, setNameSuccess] = useState("")

    const [currentPassword, setCurrentPassword] = useState("")
    const [newPassword, setNewPassword] = useState("")
    const [confirmPassword, setConfirmPassword] = useState("")
    const [showPasswords, setShowPasswords] = useState(false)
    const [savingPassword, setSavingPassword] = useState(false)
    const [passwordError, setPasswordError] = useState("")
    const [passwordSuccess, setPasswordSuccess] = useState("")

    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
    const [deleteConfirmText, setDeleteConfirmText] = useState("")
    const [deletingAccount, setDeletingAccount] = useState(false)
    const [deleteError, setDeleteError] = useState("")

    const hasEmailPassword = hasEmailPasswordProvider(user)

    const handleSaveDisplayName = async (e) => {
        e.preventDefault()
        if (!supabase || savingName) return

        setNameError("")
        setNameSuccess("")

        const check = validateDisplayName(displayName)
        if (!check.valid) {
            setNameError(check.error)
            return
        }

        try {
            setSavingName(true)
            const { error } = await supabase.auth.updateUser({
                data: { display_name: check.value },
            })
            if (error) {
                setNameError(error.message)
                return
            }
            setDisplayName(check.value)
            setNameSuccess(check.value ? "Display name updated." : "Display name cleared.")
        } catch (err) {
            setNameError(err.message || "Failed to update display name.")
        } finally {
            setSavingName(false)
        }
    }

    const handleUpdatePassword = async (e) => {
        e.preventDefault()
        if (!supabase || savingPassword) return

        setPasswordError("")
        setPasswordSuccess("")

        if (hasEmailPassword && !currentPassword) {
            setPasswordError("Current password is required.")
            return
        }

        const passwordCheck = validateNewPassword(newPassword, confirmPassword)
        if (!passwordCheck.valid) {
            setPasswordError(passwordCheck.error)
            return
        }

        try {
            setSavingPassword(true)

            if (hasEmailPassword) {
                if (!user?.email) {
                    setPasswordError("Cannot verify current password without an account email.")
                    return
                }
                const { error: verifyError } = await supabase.auth.signInWithPassword({
                    email: user.email,
                    password: currentPassword,
                })
                if (verifyError) {
                    const isAuthReject = verifyError.status === 400 || verifyError.status === 401
                    setPasswordError(isAuthReject ? "Current password is incorrect." : verifyError.message)
                    return
                }
            }

            const { error: updateError } = await supabase.auth.updateUser({
                password: newPassword,
            })
            if (updateError) {
                setPasswordError(updateError.message)
                return
            }

            setCurrentPassword("")
            setNewPassword("")
            setConfirmPassword("")
            setPasswordSuccess(hasEmailPassword ? "Password updated." : "Password set for email sign-in.")
        } catch (err) {
            setPasswordError(err.message || "Failed to update password.")
        } finally {
            setSavingPassword(false)
        }
    }

    const handleOpenDeleteConfirm = () => {
        setDeleteError("")
        setDeleteConfirmText("")
        setDeleteConfirmOpen(true)
    }

    const handleDeleteAccount = async (e) => {
        e.preventDefault()
        if (deletingAccount || deleteConfirmText !== "DELETE") return

        try {
            setDeletingAccount(true)
            setDeleteError("")
            const res = await authFetch("/account", { method: "DELETE" })
            if (!res.ok) {
                setDeleteError(await readErrorDetail(res, "Failed to delete account. Please try again."))
                return
            }
            setDeleteConfirmOpen(false)
            await onAccountDeleted?.()
        } catch (err) {
            setDeleteError(err.message || "Could not connect to the server.")
        } finally {
            setDeletingAccount(false)
        }
    }

    return (
        <div className="space-y-6">
            {/* Profile Section */}
            <form onSubmit={handleSaveDisplayName} className="space-y-3 rounded-xl border border-zinc-800 bg-[#161616] p-4">
                <div className="flex items-center gap-2 text-sm font-medium text-amber-50">
                    <User className="h-4 w-4 text-zinc-400" aria-hidden="true" />
                    <h3>Profile</h3>
                </div>

                <div className="space-y-1">
                    <span className="block text-xs text-zinc-400">Email</span>
                    <div className="h-9 flex items-center rounded-lg border border-zinc-800/80 bg-[#111111] px-3 text-xs text-gray-300 truncate">
                        {user?.email || "—"}
                    </div>
                </div>

                <div className="space-y-1.5">
                    <label htmlFor="settings-display-name" className="block text-xs font-medium text-gray-300">
                        Display name
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2">
                        <input
                            id="settings-display-name"
                            type="text"
                            value={displayName}
                            onChange={(e) => setDisplayName(e.target.value)}
                            disabled={savingName || deletingAccount}
                            placeholder="Your name"
                            className="flex-1 min-w-0 h-9 rounded-lg border border-zinc-800 bg-[#1F1F1F] px-3 text-sm text-gray-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none disabled:opacity-50"
                        />
                        <button
                            type="submit"
                            disabled={savingName || deletingAccount}
                            className="h-9 px-3.5 shrink-0 rounded-lg bg-amber-100 text-zinc-950 text-xs font-medium hover:bg-amber-200 disabled:opacity-50 transition-colors cursor-pointer"
                        >
                            {savingName ? "Saving..." : "Save name"}
                        </button>
                    </div>
                </div>

                {nameError && (
                    <div className="flex items-start gap-2 rounded-md border border-red-900/70 bg-red-950/30 px-3 py-2 text-xs text-red-300" role="alert">
                        <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                        <span>{nameError}</span>
                    </div>
                )}

                {nameSuccess && (
                    <div className="flex items-start gap-2 rounded-md border border-emerald-900/70 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-300" role="status">
                        <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                        <span>{nameSuccess}</span>
                    </div>
                )}
            </form>

            {/* Password Section */}
            <form onSubmit={handleUpdatePassword} className="space-y-3 rounded-xl border border-zinc-800 bg-[#161616] p-4">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-medium text-amber-50">
                        <KeyRound className="h-4 w-4 text-zinc-400" aria-hidden="true" />
                        <h3>{hasEmailPassword ? "Change password" : "Set a password"}</h3>
                    </div>
                    <button
                        type="button"
                        onClick={() => setShowPasswords((prev) => !prev)}
                        className="text-[11px] text-zinc-400 hover:text-gray-200 flex items-center gap-1 cursor-pointer"
                    >
                        {showPasswords ? (
                            <>
                                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Hide</span>
                            </>
                        ) : (
                            <>
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Show</span>
                            </>
                        )}
                    </button>
                </div>

                {!hasEmailPassword && (
                    <p className="text-xs text-zinc-400">
                        Add a password so you can also sign in with your email address.
                    </p>
                )}

                {hasEmailPassword && (
                    <div className="space-y-1.5">
                        <label htmlFor="settings-current-password" className="block text-xs font-medium text-gray-300">
                            Current password
                        </label>
                        <input
                            id="settings-current-password"
                            type={showPasswords ? "text" : "password"}
                            autoComplete="current-password"
                            value={currentPassword}
                            onChange={(e) => setCurrentPassword(e.target.value)}
                            disabled={savingPassword || deletingAccount}
                            placeholder="Enter current password"
                            className="w-full h-9 rounded-lg border border-zinc-800 bg-[#1F1F1F] px-3 text-sm text-gray-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none disabled:opacity-50"
                        />
                    </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                        <label htmlFor="settings-new-password" className="block text-xs font-medium text-gray-300">
                            New password
                        </label>
                        <input
                            id="settings-new-password"
                            type={showPasswords ? "text" : "password"}
                            autoComplete="new-password"
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            disabled={savingPassword || deletingAccount}
                            placeholder="At least 8 characters"
                            className="w-full h-9 rounded-lg border border-zinc-800 bg-[#1F1F1F] px-3 text-sm text-gray-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none disabled:opacity-50"
                        />
                    </div>
                    <div className="space-y-1.5">
                        <label htmlFor="settings-confirm-password" className="block text-xs font-medium text-gray-300">
                            Confirm password
                        </label>
                        <input
                            id="settings-confirm-password"
                            type={showPasswords ? "text" : "password"}
                            autoComplete="new-password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            disabled={savingPassword || deletingAccount}
                            placeholder="Re-enter new password"
                            className="w-full h-9 rounded-lg border border-zinc-800 bg-[#1F1F1F] px-3 text-sm text-gray-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none disabled:opacity-50"
                        />
                    </div>
                </div>

                {passwordError && (
                    <div className="flex items-start gap-2 rounded-md border border-red-900/70 bg-red-950/30 px-3 py-2 text-xs text-red-300" role="alert">
                        <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                        <span>{passwordError}</span>
                    </div>
                )}

                {passwordSuccess && (
                    <div className="flex items-start gap-2 rounded-md border border-emerald-900/70 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-300" role="status">
                        <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                        <span>{passwordSuccess}</span>
                    </div>
                )}

                <div className="flex justify-end">
                    <button
                        type="submit"
                        disabled={savingPassword || deletingAccount}
                        className="h-9 px-3.5 rounded-lg border border-zinc-700 bg-[#242424] text-xs font-medium text-gray-100 hover:bg-[#2E2E2E] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                        {savingPassword
                            ? "Updating..."
                            : hasEmailPassword
                                ? "Update password"
                                : "Set password"}
                    </button>
                </div>
            </form>

            {/* Danger Zone */}
            <div className="space-y-3 rounded-xl border border-red-900/60 bg-red-950/20 p-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                        <h3 className="text-sm font-medium text-red-200">Danger zone</h3>
                        <p className="mt-0.5 text-xs text-red-300/80">
                            Permanently delete your account, uploaded PDFs, extracted Markdown, and vector index.
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={handleOpenDeleteConfirm}
                        disabled={deletingAccount}
                        className="h-9 px-3.5 shrink-0 flex items-center gap-1.5 rounded-lg border border-red-800/80 bg-red-950/60 text-xs font-medium text-red-200 hover:bg-red-900/70 hover:text-white disabled:opacity-50 transition-colors cursor-pointer"
                    >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Delete account</span>
                    </button>
                </div>
            </div>

            {/* Dedicated Account Deletion Confirmation Popup */}
            <AlertDialog.Root
                open={deleteConfirmOpen}
                onOpenChange={(nextOpen) => {
                    if (!nextOpen && deletingAccount) return
                    setDeleteConfirmOpen(nextOpen)
                }}
            >
                <AlertDialog.Portal>
                    <AlertDialog.Backdrop className="fixed inset-0 z-60 bg-black/75 backdrop-blur-xs transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0" />
                    <AlertDialog.Popup className="fixed left-1/2 top-1/2 z-70 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-red-900/70 bg-[#1B1B1B] p-6 text-gray-200 shadow-2xl outline-none transition-all duration-150 data-starting-style:opacity-0 data-starting-style:scale-95 data-ending-style:opacity-0 data-ending-style:scale-95">
                        <AlertDialog.Title className="text-base font-medium text-red-100">
                            Delete your account?
                        </AlertDialog.Title>
                        <AlertDialog.Description className="mt-2 text-xs leading-relaxed text-zinc-300">
                            This action cannot be undone. All of your uploaded PDFs, extracted Markdown files, and document embeddings will be permanently erased.
                        </AlertDialog.Description>

                        <form onSubmit={handleDeleteAccount} className="mt-4 space-y-4">
                            <div className="space-y-1.5">
                                <label htmlFor="delete-account-confirm" className="block text-xs font-medium text-gray-300">
                                    Type <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-red-300">DELETE</code> to confirm
                                </label>
                                <input
                                    id="delete-account-confirm"
                                    type="text"
                                    autoComplete="off"
                                    value={deleteConfirmText}
                                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                                    disabled={deletingAccount}
                                    placeholder="DELETE"
                                    className="w-full h-9 rounded-lg border border-zinc-700 bg-[#141414] px-3 text-sm text-gray-100 placeholder:text-zinc-600 focus:border-red-700 focus:outline-none disabled:opacity-50"
                                />
                            </div>

                            {deleteError && (
                                <div className="flex items-start gap-2 rounded-md border border-red-900/70 bg-red-950/40 px-3 py-2 text-xs text-red-300" role="alert">
                                    <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                                    <span>{deleteError}</span>
                                </div>
                            )}

                            <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2 pt-1">
                                <AlertDialog.Close
                                    disabled={deletingAccount}
                                    className="h-9 px-3.5 rounded-lg border border-zinc-700 bg-[#242424] text-xs font-medium text-gray-200 hover:bg-[#2F2F2F] disabled:opacity-50 transition-colors cursor-pointer"
                                >
                                    Cancel
                                </AlertDialog.Close>
                                <button
                                    type="submit"
                                    disabled={deleteConfirmText !== "DELETE" || deletingAccount}
                                    className="h-9 px-3.5 rounded-lg bg-red-600 text-xs font-medium text-white hover:bg-red-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                >
                                    {deletingAccount ? "Deleting..." : "Permanently delete account"}
                                </button>
                            </div>
                        </form>
                    </AlertDialog.Popup>
                </AlertDialog.Portal>
            </AlertDialog.Root>
        </div>
    )
}

export default function AccountSettingsDialog({ open, onOpenChange, user, onAccountDeleted }) {
    return (
        <Dialog.Root open={open} onOpenChange={onOpenChange}>
            <Dialog.Portal>
                <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/70 backdrop-blur-xs transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0" />
                <Dialog.Popup className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-lg max-h-[90vh] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-zinc-800 bg-[#1F1F1F] p-4 sm:p-6 text-gray-200 shadow-2xl outline-none transition-all duration-150 data-starting-style:opacity-0 data-starting-style:scale-95 data-ending-style:opacity-0 data-ending-style:scale-95">
                    <div className="flex items-start justify-between gap-4 mb-5">
                        <div>
                            <Dialog.Title className="text-lg font-medium text-amber-50">
                                Account settings
                            </Dialog.Title>
                            <Dialog.Description className="mt-1 text-xs text-gray-400">
                                Manage your profile, password, and account deletion.
                            </Dialog.Description>
                        </div>
                        <Dialog.Close
                            aria-label="Close account settings"
                            className="h-8 w-8 shrink-0 flex items-center justify-center rounded-lg bg-[#2A2A2A] text-gray-400 hover:bg-[#353535] hover:text-white transition-colors cursor-pointer"
                        >
                            <X className="h-4 w-4" aria-hidden="true" />
                        </Dialog.Close>
                    </div>

                    <AccountSettingsBody user={user} onAccountDeleted={onAccountDeleted} />
                </Dialog.Popup>
            </Dialog.Portal>
        </Dialog.Root>
    )
}
