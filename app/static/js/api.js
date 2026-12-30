async function parse(res) {
  if (!res.ok) {
    let message = "Terjadi kesalahan pada server";
    try {
      const data = await res.json();
      if (data && data.detail) message = data.detail;
    } catch {
      /* keep default message */
    }
    throw new Error(message);
  }
  return res.json();
}

export async function uploadImage(file) {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/upload", { method: "POST", body: form });
  return parse(res);
}

export async function recutProject(id, margin, feather = 2) {
  const res = await fetch(`/api/${id}/cutout`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ margin, feather }),
  });
  return parse(res);
}

export async function fetchGallery() {
  const res = await fetch("/api/gallery");
  return parse(res);
}

export async function deleteProject(id) {
  const res = await fetch(`/api/${id}`, { method: "DELETE" });
  return parse(res);
}
