"""Fetch a subscribed calendar's iCalendar feed from a user-supplied address.

The server fetches addresses its users type in, so every request is checked: only http(s) to
a public internet address, never loopback, private, link-local (cloud metadata) or other
reserved ranges. The connection is pinned to the address that was checked, so a DNS answer
cannot change between the check and the request, and every redirect is checked again.
"""

import ipaddress
import socket
from urllib.parse import urljoin

import httpx

MAX_BYTES = 5_000_000
MAX_REDIRECTS = 4
TIMEOUT = httpx.Timeout(15.0, connect=10.0)
USER_AGENT = "Daybook-CalendarSync/1.0"


class FeedError(Exception):
    """A feed could not be fetched or read. The message is shown to the user."""


def normalize_url(raw: str) -> str:
    """The fetchable form of a subscription address. ``webcal://`` means ``https://``."""
    value = raw.strip()
    if value.lower().startswith("webcal://"):
        value = "https://" + value[len("webcal://") :]
    try:
        url = httpx.URL(value)
    except (httpx.InvalidURL, TypeError, ValueError):
        raise FeedError("Enter a calendar address that starts with https://.") from None
    if url.scheme not in ("http", "https") or not url.host:
        raise FeedError("Enter a calendar address that starts with https:// or webcal://.")
    if url.userinfo:
        raise FeedError("Calendar addresses with a username or password are not supported.")
    return str(url)


def public_address(host: str, port: int) -> str:
    """One public IP address for ``host``, or FeedError if it has none or any non-public one."""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError):
        raise FeedError("That calendar address could not be found.") from None
    addresses = []
    for info in infos:
        address = ipaddress.ip_address(info[4][0].split("%")[0])
        if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
            address = address.ipv4_mapped
        if not address.is_global or address.is_multicast:
            # Refuse the whole host rather than pick a public answer from a mixed set.
            raise FeedError("Calendar addresses must be on the public internet.")
        addresses.append(str(address))
    if not addresses:
        raise FeedError("That calendar address could not be found.")
    return addresses[0]


def _get(client: httpx.Client, url: httpx.URL) -> httpx.Response:
    port = url.port or (443 if url.scheme == "https" else 80)
    address = public_address(url.host, port)
    pinned = url.copy_with(host=address)
    host_header = url.host if url.port is None else f"{url.host}:{url.port}"
    request = client.build_request(
        "GET",
        pinned,
        headers={"Host": host_header, "Accept": "text/calendar, */*;q=0.5"},
        # TLS is negotiated and the certificate verified for the original host name.
        extensions={"sni_hostname": url.host},
    )
    return client.send(request, stream=True)


def fetch(raw_url: str) -> bytes:
    """The feed's body, at most MAX_BYTES. Raises FeedError with a message for the user."""
    url = httpx.URL(normalize_url(raw_url))
    try:
        with httpx.Client(
            timeout=TIMEOUT, follow_redirects=False, headers={"User-Agent": USER_AGENT}
        ) as client:
            for _ in range(MAX_REDIRECTS + 1):
                response = _get(client, url)
                try:
                    if response.is_redirect:
                        location = response.headers.get("Location")
                        if not location:
                            raise FeedError("The calendar server sent an invalid redirect.")
                        url = httpx.URL(normalize_url(urljoin(str(url), location)))
                        continue
                    if response.status_code in (401, 403, 404, 410):
                        raise FeedError(
                            "The calendar server refused this address. Check that it is the "
                            "secret or public iCal link and that it has not been reset."
                        )
                    if response.status_code >= 400:
                        raise FeedError(
                            f"The calendar server answered with an error ({response.status_code})."
                        )
                    body = bytearray()
                    for chunk in response.iter_bytes():
                        body.extend(chunk)
                        if len(body) > MAX_BYTES:
                            raise FeedError("This calendar is too large to sync (over 5 MB).")
                    return bytes(body)
                finally:
                    response.close()
            raise FeedError("The calendar address redirected too many times.")
    except httpx.TimeoutException:
        raise FeedError("The calendar server took too long to answer.") from None
    except httpx.HTTPError:
        raise FeedError("Could not connect to the calendar server.") from None
