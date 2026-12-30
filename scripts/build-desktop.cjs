const { execFileSync } = require('node:child_process');

const options = { stdio: 'inherit' };
if (process.platform === 'darwin') {
  execFileSync('zsh', ['scripts/build-mac-release.sh'], options);
} else {
  execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build'], options);
  execFileSync(process.execPath, [require.resolve('electron-builder/cli.js'), '--publish', 'never'], options);
}
