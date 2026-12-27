// Where the API lives. The same address works on the Render site and on the Vercel copy.
// When you run the app on your own computer it talks to your local server instead.
window.LIGHTWATCH_API = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? "" : "https://lightwatch-vbes.onrender.com";
