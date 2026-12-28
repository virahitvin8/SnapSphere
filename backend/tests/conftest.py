"""Keep developer credentials and hosted configuration out of offline test runs."""

import os

from app.config import Settings

if not os.environ.get("SNAPSPHERE_RUN_LIVE_SUPABASE_TESTS"):
    Settings.model_config["env_file"] = None
