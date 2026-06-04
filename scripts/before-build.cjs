// electron-builder `beforeBuild` hook orchestrator. Stages every binary the app
// bundles for a zero-install runtime, before packaging:
//   - mitmdump        (proxy capture, iOS path)
//   - adb             (Android Firebase logcat + wireless QR pairing)
// Each fetcher is idempotent (skips if already staged in resources-bin/).

const fetchMitmproxy = require("./fetch-mitmproxy.cjs");
const fetchAdb = require("./fetch-adb.cjs");

module.exports = async function (context) {
  await fetchMitmproxy(context);
  await fetchAdb(context);
  // returning true lets electron-builder continue its normal dependency step
  return true;
};
