import { useEffect, useState, useRef } from "react"
import { PanelLeft, Plus, FileText, Trash2, AlertCircle, Files } from "lucide-react"
import { AlertDialog } from "@base-ui/react/alert-dialog"
import { Button } from "@base-ui/react/button"
import { authFetch, readErrorDetail } from "../lib/supabase"

function formatCooldown(seconds) {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    const s = seconds % 60
    if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`
    if (m > 0) return s > 0 ? `${m}m ${s}s` : `${m}m`
    return `${s}s`
}

// This component is the left sidebar for managing uploaded PDFs.
// It lets the user:
// 1. upload a PDF file
// 2. see all files already uploaded
// 3. click a file to select it as the active document or delete it

export default function UploadSidebar({ activeDoc, onSelectDoc, onDocUploaded, isCollapsed = false, isCompact = false, onToggleCollapse }) {
    const [files, setFiles] = useState([])
    const [isLoading, setIsLoading] = useState(true)
    const fileInputRef = useRef(null)
    const cooldownEndRef = useRef(0)
    const [isUploading, setIsUploading] = useState(false)
    const [cooldownSeconds, setCooldownSeconds] = useState(0)
    const [deletingFile, setDeletingFile] = useState(null)
    const [confirmDeleteFile, setConfirmDeleteFile] = useState(null)
    const [error, setError] = useState("")
    const hasCooldown = cooldownSeconds > 0

    useEffect(() => {
        if (!hasCooldown) return
        const timer = setInterval(() => {
            const remaining = Math.ceil((cooldownEndRef.current - Date.now()) / 1000)
            if (remaining <= 0) {
                setCooldownSeconds(0)
                setError("")
            } else {
                setCooldownSeconds(remaining)
            }
        }, 1000)
        return () => clearInterval(timer)
    }, [hasCooldown])

    const fetchFiles = async (signal) => {
        try {
            setIsLoading(true)
            const res = await authFetch("/list_files", { signal })
            if (!res.ok) {
                throw new Error(await readErrorDetail(res, "Failed to load documents from the server."))
            }
            const data = await res.json()
            setFiles(data.files || [])
            setError("")
        } catch (err) {
            if (err.name !== "AbortError") {
                console.error("Failed to fetch files from backend:", err)
                setError(err.message || "Could not connect to the server.")
            }
        } finally {
            setIsLoading(false)
        }
    }

    useEffect(() => {
        const controller = new AbortController()
        fetchFiles(controller.signal)

        return () => controller.abort()
    }, [])

    const handleFileChange = async (e) => {
        const selectedFile = e.target.files?.[0]
        if (!selectedFile) return

        try {
            setIsUploading(true)
            setError("")

            const formData = new FormData()
            formData.append("file", selectedFile)

            const res = await authFetch("/upload", {
                method: "POST",
                body: formData,
            })

            if (res.ok) {
                let uploadedDoc = null
                try {
                    const data = await res.json()
                    if (data?.filename) {
                        uploadedDoc = data.filename.replace(/(\.pdf)+$/i, "")
                    }
                } catch {
                    // ignore non-JSON bodies
                }
                await fetchFiles()
                if (uploadedDoc) {
                    onDocUploaded?.(uploadedDoc)
                }
            } else {
                const message = await readErrorDetail(res, "Failed to upload file.")
                if (res.status === 429) {
                    const retryAfter = parseInt(res.headers.get("Retry-After") || "0", 10)
                    if (retryAfter > 0) {
                        cooldownEndRef.current = Date.now() + retryAfter * 1000
                        setCooldownSeconds(retryAfter)
                    }
                }
                setError(message)
            }
        } catch (err) {
            console.error("Upload error:", err)
            setError("Upload failed. Could not connect to the server.")
        } finally {
            setIsUploading(false)
            e.target.value = ""
        }
    }

    const handleDeleteFile = async (file) => {
        if (!file || deletingFile) return

        try {
            setDeletingFile(file)
            setError("")

            const res = await authFetch(`/files/${encodeURIComponent(file)}`, {
                method: "DELETE",
            })

            if (!res.ok) {
                setError(await readErrorDetail(res, `Failed to delete "${file}".`))
                return
            }

            setFiles((prev) => prev.filter((item) => item !== file))
            if (activeDoc === file) {
                onSelectDoc?.(null)
            }
        } catch (err) {
            console.error("Delete error:", err)
            setError("Delete failed. Could not connect to the server.")
        } finally {
            setDeletingFile(null)
            setConfirmDeleteFile(null)
        }
    }

    return (
        <div className="relative flex flex-col w-full h-full rounded-2xl bg-[#1F1F1F] overflow-hidden" id="upload-sidebar-container">
            {!isCompact && (
                <button
                    type="button"
                    onClick={onToggleCollapse}
                    aria-label="Expand sources panel"
                    title="Expand sources panel"
                    aria-hidden={!isCollapsed}
                    tabIndex={isCollapsed ? 0 : -1}
                    className={`group absolute inset-0 flex h-full w-full flex-col items-center justify-center gap-2 rounded-2xl bg-[#1F1F1F] px-1 hover:bg-[#262626] transition-[opacity,transform,visibility,background-color] duration-200 ease-out motion-reduce:transition-none cursor-pointer select-none ${
                        isCollapsed
                            ? "opacity-100 scale-100 visible pointer-events-auto delay-75"
                            : "opacity-0 scale-95 invisible pointer-events-none"
                    }`}
                >
                    <span className="relative flex h-10 w-10 items-center justify-center rounded-full bg-zinc-800 border border-zinc-700/60 text-amber-50 transition-all duration-150 group-hover:scale-105 group-hover:bg-zinc-700/80 group-active:scale-95 motion-reduce:transition-none">
                        <Files className="h-5 w-5" aria-hidden="true" />
                        {isUploading && (
                            <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-blue-400 animate-pulse ring-2 ring-[#1F1F1F]" />
                        )}
                    </span>
                    <span className="text-[11px] font-medium text-gray-300 group-hover:text-white transition-colors">Sources</span>
                </button>
            )}

            <div
                aria-hidden={isCompact ? undefined : isCollapsed}
                inert={isCompact ? undefined : isCollapsed}
                className={
                    isCompact
                        ? "flex flex-col w-full min-w-0 h-full min-h-0"
                        : `flex flex-col w-full min-w-50 h-full min-h-0 transition-[opacity,visibility] duration-200 ease-out motion-reduce:transition-none ${
                              isCollapsed
                                  ? "opacity-0 invisible pointer-events-none select-none"
                                  : "opacity-100 visible pointer-events-auto delay-75"
                          }`
                }
            >
                {/* Top row: section title + left-panel collapse button */}
                {!isCompact && (
                    <div className="w-full h-15 px-5 flex items-center justify-between" id="Title">
                        <h2 className="text-gray-200"> Sources </h2>
                        <Button
                            onClick={onToggleCollapse}
                            aria-label="Collapse sources panel"
                            title="Collapse sources panel"
                            className="h-8 w-8 flex items-center bg-[#1F1F1F] justify-center rounded-2xl hover:bg-[#484848] active:scale-95 transition-all cursor-pointer"
                        >
                            <PanelLeft className="h-4 w-4 text-amber-50" aria-hidden="true" />
                        </Button>
                    </div>
                )}

                {/* Upload button area */}
                <div
                    className={`w-full h-10 flex items-center justify-center ${
                        isCompact ? "mt-4 mb-4 px-4 sm:px-5" : "my-5 px-5"
                    }`}
                    id="Upload Button"
                >
                    <Button
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isUploading || cooldownSeconds > 0}
                        className="flex gap-2 rounded-2xl justify-center bg-[#0E0E0E] w-full h-full items-center cursor-pointer hover:bg-[#151515] disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
                        <Plus className="h-4 w-4 text-white"/>
                        <h2 className="text-gray-200">
                            {isUploading
                                ? "Uploading..."
                                : cooldownSeconds > 0
                                    ? `Wait ${formatCooldown(cooldownSeconds)}`
                                    : "Upload PDF files"}
                        </h2>
                    </Button>

                    <input
                        type="file"
                        accept=".pdf"
                        ref={fileInputRef}
                        onChange={handleFileChange}
                        className="hidden"
                    />
                </div>

                {error && (
                    <div className={`${isCompact ? "mx-4 sm:mx-5" : "mx-5"} mb-3 flex items-start gap-2 rounded-md border border-red-900/70 bg-red-950/30 px-3 py-2 text-xs text-red-300`} role="alert">
                        <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                        <span className="wrap-break-word">{error}</span>
                    </div>
                )}

                {/* File list section */}
                <div className={`${isCompact ? "mt-2 px-4 sm:px-5 pb-4" : "mt-4 px-5 pb-3"} flex-1 overflow-y-auto`}>
                    <h2 className="text-gray-400 font-medium text-sm"> Files </h2>

                    {isLoading ? (
                        <p className="text-xs text-gray-500 my-2">Loading files...</p>
                    ) : files.length === 0 ? (
                        <p className="text-xs text-gray-500 my-2">No documents found.</p>
                    ) : (
                        <ul className="my-2 px-0.5 max-w-full flex flex-col gap-1.5">
                            {files.map((file) => {
                                const isSelected = activeDoc === file
                                const isDeleting = deletingFile === file

                                return (
                                    <li
                                        key={file}
                                        className={`group text-[14px] flex items-center justify-between gap-2 px-2 py-1 rounded-lg transition-colors ${
                                            isSelected
                                                ? "text-blue-400 bg-blue-950/40 font-medium"
                                                : "text-gray-300 hover:text-white hover:bg-[#2A2A2A]"
                                        }`}
                                    >
                                        <button
                                            type="button"
                                            onClick={() => onSelectDoc?.(file)}
                                            aria-current={isSelected ? "true" : undefined}
                                            title={file}
                                            className="flex flex-1 min-w-0 items-center gap-2 py-0.5 text-left outline-none focus-visible:text-white cursor-pointer"
                                        >
                                            <FileText className="h-4 w-4 shrink-0 text-blue-400" aria-hidden="true" />
                                            <span className="truncate">{file}</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setConfirmDeleteFile(file)}
                                            disabled={Boolean(deletingFile)}
                                            aria-label={`Delete ${file}`}
                                            title={`Delete ${file}`}
                                            className="shrink-0 rounded p-1 text-gray-500 opacity-70 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus:opacity-100 hover:bg-zinc-700 hover:text-red-400 disabled:opacity-30 transition-all cursor-pointer"
                                        >
                                            <Trash2 className={`h-3.5 w-3.5 ${isDeleting ? "animate-pulse text-red-400" : ""}`} aria-hidden="true" />
                                        </button>
                                    </li>
                                )
                            })}
                        </ul>
                    )}
                </div>
            </div>

            <AlertDialog.Root
                open={Boolean(confirmDeleteFile)}
                onOpenChange={(open) => {
                    if (!open && !deletingFile) {
                        setConfirmDeleteFile(null)
                    }
                }}
            >
                <AlertDialog.Portal>
                    <AlertDialog.Backdrop className="fixed inset-0 z-60 bg-black/75 backdrop-blur-xs transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0" />
                    <AlertDialog.Popup className="fixed left-1/2 top-1/2 z-70 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-zinc-800 bg-[#1B1B1B] p-6 text-gray-200 shadow-2xl outline-none transition-all duration-150 data-starting-style:opacity-0 data-starting-style:scale-95 data-ending-style:opacity-0 data-ending-style:scale-95">
                        <AlertDialog.Title className="text-base font-medium text-amber-50">
                            Delete document?
                        </AlertDialog.Title>
                        <AlertDialog.Description className="mt-2 text-xs leading-relaxed text-zinc-300 wrap-break-word">
                            Permanently delete <span className="font-medium text-white">{confirmDeleteFile}</span>, its extracted Markdown, and its search index? This cannot be undone.
                        </AlertDialog.Description>

                        <div className="mt-5 flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2">
                            <AlertDialog.Close
                                disabled={Boolean(deletingFile)}
                                className="h-9 px-3.5 rounded-lg border border-zinc-700 bg-[#242424] text-xs font-medium text-gray-200 hover:bg-[#2F2F2F] disabled:opacity-50 transition-colors cursor-pointer"
                            >
                                Cancel
                            </AlertDialog.Close>
                            <button
                                type="button"
                                onClick={() => handleDeleteFile(confirmDeleteFile)}
                                disabled={Boolean(deletingFile)}
                                className="h-9 px-3.5 rounded-lg bg-red-600 text-xs font-medium text-white hover:bg-red-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                            >
                                {deletingFile ? "Deleting..." : "Delete"}
                            </button>
                        </div>
                    </AlertDialog.Popup>
                </AlertDialog.Portal>
            </AlertDialog.Root>
        </div>
    )
}
