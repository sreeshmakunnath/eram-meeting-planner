// Browser side of every file upload: asks the app's upload route for permission (the route checks access and
// decides where the file goes), then sends the file straight to storage with a progress callback. Returns the
// storage key, which the form then hands to the action that checks and attaches the file.

export async function uploadFile(
  endpoint: string,
  file: File,
  contentType: string,
  extra: Record<string, string | number> = {},
  onProgress?: (percent: number) => void,
): Promise<string> {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...extra, fileName: file.name, size: file.size, contentType }),
  });
  const ticket = (await res.json().catch(() => ({}))) as { key?: string; url?: string; headers?: Record<string, string>; error?: string };
  if (!res.ok || !ticket.key || !ticket.url) throw new Error(ticket.error || "The upload couldn't be started. Please try again.");

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", ticket.url!);
    for (const [k, v] of Object.entries(ticket.headers ?? {})) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`The upload failed (${xhr.status}). Please try again.`)));
    xhr.onerror = () => reject(new Error("The upload failed. Check your connection and try again."));
    xhr.send(file);
  });
  return ticket.key;
}
