# Form-45 file permissions

New evidence directories are created with mode `0700`. New evidence files are created with mode `0600`.

Existing files are left unchanged by the application. To migrate an already populated directory after confirming the API service account owns it:

```bash
chmod 700 "$STORAGE_LOCAL_DIR"
chmod 600 "$STORAGE_LOCAL_DIR"/*
```

Do not serve this directory as public static files. Downloads stay on the authorized evidence API.
