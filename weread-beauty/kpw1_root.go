//go:build kpw1 || webkit

package main

import _ "embed"

const legacyWebKitBuild = true
const cdnPrefix = "/__wb__/cdn-v4"

// The 5.6.1.1 CA bundle predates the DigiCert Global Root G2 chain served
// by weread.qq.com and its CDN. Keep this certificate inside the binary.
//
//go:embed local-proxy/digicert-global-root-g2.pem
var kindleExtraRoot string
