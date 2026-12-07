# Servers

| app | domain | prod port (blue/green) | dev port | folder | user | service | update | backup |
|---|---|---|---|---|---|---|---|---|
| tahator | (not chosen; IP with self-signed cert) | 8301 / 8302 | 8300 | /opt/tahator/slots | tahator | tahator@blue, tahator@green | signed pull, deploy.md | nightly on the server, outside host open |
