// Downloads the Python the auto-importer and the Secret Shop helper run on, so players don't have to install one:
// python.org's "embeddable package" plus a few libraries, unpacked into importer/python and shipped with the app.
//
// Usage: bun importer/python.ts
//
// The download is checked against a pinned SHA-256. Python is under the PSF licence, which allows shipping it.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const VERSION = "3.12.10";
const FILE = `python-${VERSION}-embed-amd64.zip`;
const URL = `https://www.python.org/ftp/python/${VERSION}/${FILE}`;
const SHA256 = "4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3";

const root = join(import.meta.dir, "..");
const zip = join(root, "tools", FILE);
const target = join(import.meta.dir, "python");
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

if (!existsSync(zip) || sha256(readFileSync(zip)) !== SHA256) {
  console.log("Downloading " + URL);
  const response = await fetch(URL);
  if (!response.ok) throw new Error(`Download failed (${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (sha256(bytes) !== SHA256) throw new Error(`Checksum mismatch for ${FILE}: got ${sha256(bytes)}`);
  mkdirSync(join(root, "tools"), { recursive: true });
  writeFileSync(zip, bytes);
}

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
// Windows' own tar unpacks zip files. It is named in full, because a different tar earlier on the PATH (Git's)
// reads "D:" as a remote host.
const tar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
const unpack = Bun.spawnSync([tar, "-xf", zip, "-C", target]);
if (unpack.exitCode !== 0) throw new Error("Could not unpack: " + unpack.stderr.toString());

// The libraries the Secret Shop helper needs (shop/service.py): reading the game window and finding buttons in
// the picture. Each is a wheel from PyPI, pinned by checksum; a wheel is a zip file, so no pip is needed.
const WHEELS = [
  { file: "numpy-2.5.5-cp312-cp312-win_amd64.whl", url: "https://files.pythonhosted.org/packages/d1/71/b1ce51834c21020d189332979d38ba7350eb6cd7ca8c8ec424a663b0ca6f/numpy-2.5.5-cp312-cp312-win_amd64.whl", sha256: "919eb420662b0b4ba34889df503f3d5329775b0c1d5f7e5f5af4fba8315b1e30" },
  { file: "opencv_python_headless-4.14.0.94-cp37-abi3-win_amd64.whl", url: "https://files.pythonhosted.org/packages/ad/8d/db8673846ee53cbb5de4c2b4decc11cf733e203eb7d5146297869f69bd48/opencv_python_headless-4.14.0.94-cp37-abi3-win_amd64.whl", sha256: "cbed65415b8f6a9541c705afe3e64795840524d0ff3bc58f507826284a1dc64b" },
  { file: "pywin32-312-cp312-cp312-win_amd64.whl", url: "https://files.pythonhosted.org/packages/03/d9/77040d3b43df3f3be32ea289433d660d2727f5ba327bc73be835127d9d60/pywin32-312-cp312-cp312-win_amd64.whl", sha256: "b457f6d628a47e8a7346ce22acb7e1a46a4a78b52e1d17e1af56871bd19a93bc" },
  { file: "windows_capture-2.0.1-cp39-abi3-win_amd64.whl", url: "https://files.pythonhosted.org/packages/6c/02/cdb3c75e60863e94fbd53c2b3607e61af5d464a4f9301e45897fcb08dbfa/windows_capture-2.0.1-cp39-abi3-win_amd64.whl", sha256: "209c2318e2168802b9afd1005e99499639e8835e71a1e188a3ddc77c7ccc3f04" },
];
const packages = join(target, "Lib", "site-packages");
mkdirSync(packages, { recursive: true });
for (const wheel of WHEELS) {
  const saved = join(root, "tools", wheel.file);
  if (!existsSync(saved) || sha256(readFileSync(saved)) !== wheel.sha256) {
    console.log("Downloading " + wheel.url);
    const response = await fetch(wheel.url);
    if (!response.ok) throw new Error(`Download failed (${response.status})`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (sha256(bytes) !== wheel.sha256) throw new Error(`Checksum mismatch for ${wheel.file}: got ${sha256(bytes)}`);
    writeFileSync(saved, bytes);
  }
  const unzip = Bun.spawnSync([tar, "-xf", saved, "-C", packages]);
  if (unzip.exitCode !== 0) throw new Error(`Could not unpack ${wheel.file}: ` + unzip.stderr.toString());
}
// pywin32's two shared libraries have to sit beside python.exe to be found
for (const name of readdirSync(join(packages, "pywin32_system32"))) cpSync(join(packages, "pywin32_system32", name), join(target, name));
// Parts nothing here uses: video files, COM and web-server support, help files, test suites
for (const name of readdirSync(join(packages, "cv2"))) if (/^opencv_videoio_ffmpeg/.test(name)) rmSync(join(packages, "cv2", name));
for (const name of [join("cv2", "data"), "win32com", "win32comext", "adodbapi", "isapi", "pywin32_system32", "PyWin32.chm", join("numpy", "_core", "tests"), join("numpy", "tests"), join("numpy", "f2py")]) rmSync(join(packages, name), { recursive: true, force: true });

// The embeddable package only looks where this file says. ".." is the importer folder, where capture.py's
// scapy library sits; the rest is where the wheels above went.
const [major, minor] = VERSION.split(".");
const paths = [`python${major}${minor}.zip`, ".", "..", "Lib\\site-packages", "Lib\\site-packages\\win32", "Lib\\site-packages\\win32\\lib", "Lib\\site-packages\\pythonwin"];
writeFileSync(join(target, `python${major}${minor}._pth`), [...paths, ""].join("\n"));
console.log("Python " + VERSION + " is in " + target);
