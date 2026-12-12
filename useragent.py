"""The User-Agent HEADWATERS sends to the open data services it reads.

Some providers (Wikimedia, for one) ask automated clients to identify a
contact. That contact is configuration, not code: set the environment variable
HEADWATERS_CONTACT (an email address or a project URL) where the server runs,
for example in the Render dashboard's Environment tab. It is never committed.
Without it, requests carry the project name only.
"""
import os


def user_agent(product="Headwaters/1.0"):
    contact = os.environ.get("HEADWATERS_CONTACT", "").strip()
    return f"{product} (water-security research{'; ' + contact if contact else ''})"


USER_AGENT = user_agent()
