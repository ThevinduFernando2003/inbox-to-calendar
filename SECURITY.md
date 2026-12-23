# Security Policy

Please report vulnerabilities privately with **Security → Report a vulnerability** on this repository, not in a public issue.

## Design rules
- No external network calls (`UrlFetchApp` is never used). Contributions must keep it that way.
- The dashboard web app is deployed as *Execute as: Me* and *Access: Only myself*.
- The dashboard builds its page with `textContent`, so email subjects can't inject HTML.
- Events are only renamed or cancelled automatically if this script created them (tagged `inbox2cal`).
