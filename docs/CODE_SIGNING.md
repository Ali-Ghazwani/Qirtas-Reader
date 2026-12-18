# Code signing policy

This page says which Qirtas Reader files are signed, who signs them, and what the app sends over the network.

## Status

The files of version 1.0.0 are **not signed**. Windows shows "Unknown publisher" for them. Check each download against `SHA256SUMS.txt` ([how](INSTALL.md#check-your-download)).

Signed Windows files will come from the free service below, once the project is accepted.

## Who signs

Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org).

| Role | Who |
| ---- | --- |
| Committers and reviewers | [Ali-Ghazwani](https://github.com/Ali-Ghazwani) |
| Approvers | [Ali-Ghazwani](https://github.com/Ali-Ghazwani) |

The project has one maintainer. Every signing request is approved by hand, for one release at a time.

## What is signed

- Only the Windows installer and the Windows portable `.exe`.
- Only files built from this repository by an automated build.
- Nothing from another project. Third-party code, such as Electron, is included as published by its authors.

## Privacy policy

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

The only network request is the update check. It runs when you choose **Help → Check for Updates…**, or when you turn on the automatic check in Settings. It asks GitHub for the newest release number and installs nothing. See [Privacy](PRIVACY.md).
