// CRA 5 passes lanUrlForConfig to allowedHosts when the API proxy is enabled,
// but only populates it for wildcard bindings. Keep our loopback binding.
const devServer = require('react-dev-utils/WebpackDevServerUtils');
const { prepareUrls, prepareProxy } = devServer;
devServer.prepareUrls = (protocol, host, ...args) => {
  const urls = prepareUrls(protocol, host, ...args);
  if (host === '127.0.0.1' && !urls.lanUrlForConfig) {
    urls.lanUrlForConfig = host;
  }
  return urls;
};

// CRA rewrites Origin to the proxy target (including a trailing slash on
// Windows). Preserve the browser's actual Origin and Host for local checks.
devServer.prepareProxy = (...args) => {
  const proxies = prepareProxy(...args);
  for (const proxy of proxies || []) {
    delete proxy.onProxyReq;
    proxy.changeOrigin = false;
  }
  return proxies;
};

require('react-scripts/scripts/start');
