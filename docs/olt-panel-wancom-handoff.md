# WANCOM design handoff for the original OLT panel

Apply this work in the **original OLT panel repository**. Keep the panel as a standalone app with its existing frontend, backend, authentication and OLT connection. Use **FYP.V3 Admin Portal** as the visual reference. The deliverable is the original panel with a WANCOM interface and one focused customer device view.

## Start here

This Markdown file is the handoff. Work in your existing copy of the original OLT panel. The WANCOM design reference is available in the [FYP.V3 Admin Portal source](https://github.com/usmanali2044/wancom-updated/tree/b18f9e71bb2eb58585b6034521ac84e937f31399/admin-portal). Use the links below to read the exact components and styles. No separate WANCOM files or screenshots are needed.

If you do not already have the original OLT source, get the approved repository access from the owner. If implementing a live binding or IP assignment, confirm the device/interface, permitted subnet and DHCP or binding authority with the owner. Use the simulated OLT for implementation before applying anything live.

## Design reference and skill

Use the same `design-taste-frontend` skill used on the WANCOM portal. Load its `SKILL.md` before implementation. Match the current WANCOM interface using the linked source and the design directions below. If the skill is unavailable, follow these references and verify the rendered pages directly.

- Match the left sidebar, compact top bar, content widths, typography, teal accents, borders and spacing. WANCOM uses DM Sans for body text and Manrope for headings. Read the workspace styles for the current palette, spacing and navigation behavior. The light workspace uses a pale canvas and white panels. The dark theme uses deep green surfaces with the same hierarchy.
- Give the Customer Device page a WANCOM-style header. Keep Router and Linked ONU as separate groups. Place observed and configured values next to each other for easy comparison. Put bind and IP assignment actions beside their corresponding fields and use the same confirmation dialog style across both actions.
- Apply that design to login, overview, customer device, ONU, ports, alarms, history and existing settings pages. Reuse the same buttons, labels, tables, badges, form fields and dialogs throughout.
- Reuse the WANCOM light and dark themes. Match mobile navigation, keyboard focus, form errors, loading and empty states.
- Keep the original panel's Next.js/React structure and API routes. Adapt component markup and design tokens to that stack. For example, use the existing OLT panel shell and theme state to render WANCOM-styled components.
- Use real panel data in the final interface. Use the simulated OLT when developing or checking offline states.

## Customer Device

Create a **Customer Device** section for the **single router that the panel already shows**. Match it using the source's stable device ID or a verified configured association. Keep separate records for the router and the ONU. If the source cannot reliably link them, show that the association needs confirmation.

| Section | Required fields and behavior |
| --- | --- |
| Router | Display the existing router name or model, connection status, last observed address and WAN MAC where the source identifies it. Do not create a second record when a device refreshes. |
| Linked ONU | Display the linked ONU serial or ID, PON port, online/offline state, and available optical readings in dBm. Show when a reading was last updated. |
| MAC binding | Pre-fill the MAC actually observed for the selected router. Label it **Observed MAC**. Show **Bound MAC** separately. Validate and normalize the MAC, confirm the target device, and report **Bound** only after the supported backend operation succeeds and the binding is read back. |
| Local IP | Show **Observed IP** separately from **Assigned IP** and identify which interface the value refers to. Offer **Assign local IP** only where an existing authorized DHCP reservation or device management API supports it. Allocate an available address in the configured subnet or allow an authorized operator to choose one from that range. Verify the reservation and show whether the address has been observed yet. |

### Device data and access rules

- Read the router and ONU data from the original APIs. Identify the exact relationship from their response schemas and a sanitized sample. The API advertises ONU list, ONU details and devices beneath an ONU. Treat the actual backend schema and supported commands as the source of truth.
- A learned MAC entry and a MAC binding represent different states. A WAN MAC, a Wi-Fi MAC, and an ONU identifier can refer to different interfaces. If the source returns multiple MACs and nobody has confirmed which is the router's WAN MAC, ask the operator to identify it before showing the bind action.
- For a local IP assignment, verify the target interface, network/subnet, DHCP scope, available address, and current leases/reservations. Exclude the gateway, device infrastructure addresses, and addresses already in use. Do not assume a LAN DHCP reservation is visible to an OLT on the WAN side. If the panel cannot read or manage that network, keep assignment unavailable and show the observed address or an explicit empty state.
- Keep the panel frontend and API addresses separate from the router's address. The current SSH forwards are frontend `13000 → 3000` and API `18000 → 8000`. Assigning a router address does not change those forwards.
- Viewer accounts can read the device, ONU, MAC and IP states. Only an authorized operator can bind or unbind a MAC or assign an IP through a supported backend operation. Enforce roles on the server, record actor and outcome, and retain the original command allowlist, blocked-command checks and confirmations.
- If the original panel lacks a supported backend operation for MAC binding or addressing, deliver the read-only fields with a clear unavailable state. A UI toggle or database note must never be displayed as an enforced binding or active reservation.

## Implementation and acceptance checks

1. Run the original panel with its simulated backend. Identify which endpoint supplies the existing router, the linked ONU and observed IP/MAC data.
2. Apply the WANCOM shell, theme tokens and shared components before restyling the individual pages.
3. Add the Customer Device view. Use separate labels for observed, assigned, confirmed and unavailable states. Preserve the existing OLT overview and telemetry pages.
4. Verify the device view on desktop and mobile in light and dark mode. Check missing data, stale readings, disconnected OLT, and a router with an unknown ONU relationship.
5. Verify that a viewer cannot submit a write. In the simulated environment, check a valid binding/reservation, a duplicate MAC/IP, an out-of-subnet IP and an upstream failure. No operation should display success until the backend confirms it.
6. Run the original panel test suite. Submit the patch for the owner to review before applying it to the live panel. The owner validates the target device and network scope before any live binding or reservation.

## Open these WANCOM design references

These links point to the published FYP.V3 snapshot. Use them as references while keeping the OLT panel's own data and routes.

| What to match | Source |
| --- | --- |
| Global typography, tables, buttons and form styling | [styles.css](https://github.com/usmanali2044/wancom-updated/blob/b18f9e71bb2eb58585b6034521ac84e937f31399/admin-portal/src/styles.css) and [theme.css](https://github.com/usmanali2044/wancom-updated/blob/b18f9e71bb2eb58585b6034521ac84e937f31399/admin-portal/src/theme.css) |
| Sidebar, breadcrumb, compact top bar and mobile menu | [DashboardLayout.jsx](https://github.com/usmanali2044/wancom-updated/blob/b18f9e71bb2eb58585b6034521ac84e937f31399/admin-portal/src/layouts/DashboardLayout.jsx), [workspace.css](https://github.com/usmanali2044/wancom-updated/blob/b18f9e71bb2eb58585b6034521ac84e937f31399/admin-portal/src/layouts/workspace.css) and [ops-workspace.css](https://github.com/usmanali2044/wancom-updated/blob/b18f9e71bb2eb58585b6034521ac84e937f31399/admin-portal/src/layouts/ops-workspace.css) |
| Page headers, status badges, summary cards, theme toggle and icons | [Shared components](https://github.com/usmanali2044/wancom-updated/tree/b18f9e71bb2eb58585b6034521ac84e937f31399/admin-portal/src/components) |
| WANCOM device page styling and grouping | [OltDevicesPage.jsx](https://github.com/usmanali2044/wancom-updated/blob/b18f9e71bb2eb58585b6034521ac84e937f31399/admin-portal/src/pages/OltDevicesPage.jsx) |
| WANCOM brand mark | [wancom-logo.png](https://github.com/usmanali2044/wancom-updated/blob/b18f9e71bb2eb58585b6034521ac84e937f31399/admin-portal/public/assets/wancom-logo.png) |

## Work and test in the original OLT repository

- Screens and page layout are under `frontend/src/app/`. Shared components and controls are under `frontend/src/components/`. Review the existing global stylesheet and theme provider first.
- Read the original backend routers, schemas and device command policy before adding controls. Use the existing ONU list, ONU detail and ONU device data to identify the single router and its association.
- Follow the original panel's setup. In a local copy, run `make setup`, configure local secrets from `.env.example`, start `make fake` and `make frontend` in separate terminals, and run `make test`. If another local service already uses ports 3000 or 8000, choose an available development port in the original panel configuration.
- Return the change as a patch or pull request for the OLT owner to review and apply. Include a short record of the pages changed, what worked against the simulator, and any live write capability that still needs the owner's verification.

Keep real configuration, passwords, SSH keys, tunnel tokens and customer records in their existing access-controlled channels. This handoff uses the published WANCOM source as the design reference.
