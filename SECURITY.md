# Security Policy

## Reporting a vulnerability

We take security vulnerabilities in Slate seriously.

If you discover a potential security vulnerability, please report it privately rather than opening a public GitHub issue.

Use GitHub's private vulnerability reporting feature for this repository:

https://github.com/readslate/slate/security/advisories/new

Please include as much information as possible:

- A description of the vulnerability.
- Steps to reproduce the issue.
- The potential impact.
- Affected versions or components.
- Screenshots, logs or proof-of-concept material, if applicable.

Avoid including sensitive personal information in your report.

## What to report

Examples of security issues include:

- Arbitrary code execution.
- Unsafe handling of downloaded or imported content.
- File-system access outside intended boundaries.
- Exposure or corruption of locally stored user data.
- Insecure communication between the desktop application and browser extensions.
- Cross-origin or local interface vulnerabilities.
- Dependency vulnerabilities that have a meaningful impact on Slate.

## What happens after a report?

The maintainers will review the report, investigate the issue and work towards an appropriate fix.

Please allow reasonable time for investigation and remediation before publicly disclosing an unpatched vulnerability.

We will coordinate disclosure with the reporter wherever possible.

## Supported versions

Security fixes will primarily target the latest maintained release.

Older versions may not receive security updates.

## Responsible disclosure

We appreciate responsible security research and will acknowledge valid reports where appropriate, with the reporter's permission.

Please do not exploit vulnerabilities, access other people's data or disrupt services while investigating or reporting an issue.
