# CloudClosure for Kindle Scribe 2024 5.17.3

This KUAL extension is only for the Kindle Scribe 2024 firmware build
`030-juno_1703_pisco_bellatrix3-438649`.

Copy the `cloudclosure-scribe-5.17.3` directory to `/mnt/us/extensions/`, open KUAL, and select
either **Apply patch** or **Restore original**. A successful operation reboots the Kindle.

The scripts verify the current byte before writing and stop on an unexpected firmware. Logs are
written to `/mnt/us/cloudclosure-scribe-5.17.3.log`.
