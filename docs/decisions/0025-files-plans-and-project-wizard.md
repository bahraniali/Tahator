# 0025 Photos, plans (CAD) and the project wizard

Date: 2026-12-08. Meeting 2 (photos, plans and attachments) and meeting 1 §6 (project with floor table), asked again by the owner.

## Decision
- Every file has a kind label (photo, render, architecture/structure/MEP plan, receipt, permit, deed, other); a project plan may name a floor and then also shows on that floor's units (all floors when empty).
- Accepted types are read from the first bytes: JPEG, PNG, WebP, HEIC, PDF, ZIP, DWG, DXF, DWF, IFC, SKP and RVT (OLE header plus the .rvt name), and .txt. A file whose bytes are not on the list is refused, whatever its name. Nothing uploaded is opened, converted or run; CAD and ZIP are download only.
- Limit 85 MB per file (the proxy in front allows 90 MB; the meeting's 100 MB needs the proxy limit raised by the one-time root install step). Large files go as raw bytes (`documents.put`), not base64.
- Catalog items take files; the first photo shows on the quote menu card.
- «پروژه تازه» is a six-step guide (`/project-wizard`): name, builder and landowner (made inline if missing), permit, floors × units with area and price per m², the floor table edited by tap (landowner's units marked), review. The project and its units are saved in one transaction. The draft stays on the device until saved.
- Project page `/projects/:id`: facts, floor table coloured by share in deals, add units, project files, and a unit's files with its inherited plans.
