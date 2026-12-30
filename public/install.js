// Capture the browser's one-shot install prompt even before settings opens.
let prompt;
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
let added = false;
function refresh() {
  const button = document.getElementById('installApp');
  if (!button) return;
  button.textContent = added || installed() ? '已安装' : prompt ? '安装' : '安装方法';
  button.disabled = !!(added || installed());
}
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  prompt = e;
  refresh();
});
addEventListener('appinstalled', () => {
  added = true;
  prompt = null;
  refresh();
});
export function mountInstall(help) {
  refresh();
  document.getElementById('installApp').onclick = async () => {
    if (!prompt) return help();
    const event = prompt;
    prompt = null;
    refresh();
    try {
      await event.prompt();
      if ((await event.userChoice).outcome === 'accepted') added = true;
      refresh();
    } catch {
      help();
    }
  };
}
