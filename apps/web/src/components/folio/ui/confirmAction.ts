// Native modal focus handling also works inside an existing dialog.
export function confirmAction(message: string, action: string): Promise<boolean> {
  const dialog = document.createElement("dialog");
  dialog.className = "folio-confirm-action";
  dialog.setAttribute("aria-label", action);
  const description = document.createElement("p");
  description.textContent = message;
  const actions = document.createElement("footer");
  const cancel = document.createElement("button");
  cancel.textContent = "取消";
  cancel.autofocus = true;
  cancel.onclick = () => dialog.close();
  const accept = document.createElement("button");
  accept.textContent = action;
  accept.onclick = () => dialog.close("accept");
  actions.append(cancel, accept);
  dialog.append(description, actions);
  document.body.append(dialog);
  return new Promise(resolve => {
    function dismiss() { dialog.close(); }
    window.addEventListener("hashchange", dismiss);
    dialog.onclose = () => {
      window.removeEventListener("hashchange", dismiss);
      dialog.remove();
      resolve(dialog.returnValue === "accept");
    };
    dialog.showModal();
  });
}
