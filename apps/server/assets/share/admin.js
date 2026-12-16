// The server admin page's one script (ADR-0065 rule 6.4): a Copy button for a new token or temporary password. Without it the token is still
// in a read-only field to select and copy, so the page works without script.
for (const button of document.querySelectorAll("button[data-copy]")) {
  const field = document.getElementById(button.dataset.copy);
  const status = document.getElementById("copy-status");
  if (!field || !navigator.clipboard) continue;
  button.hidden = false;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(field.value);
      button.textContent = "Copied";
      if (status) status.textContent = button.dataset.copied ?? "The token is copied to the clipboard.";
    } catch {
      field.select();
    }
  });
}
