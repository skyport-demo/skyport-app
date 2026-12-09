/* Thin wrapper around the SkyPort REST API + session storage. */
const API = (() => {
  const TOKEN_KEY = "skyport_token";
  const USER_KEY = "skyport_user";

  function token() {
    return localStorage.getItem(TOKEN_KEY);
  }

  function user() {
    try {
      return JSON.parse(localStorage.getItem(USER_KEY) || "null");
    } catch (err) {
      return null;
    }
  }

  function setSession(newToken, newUser) {
    localStorage.setItem(TOKEN_KEY, newToken);
    localStorage.setItem(USER_KEY, JSON.stringify(newUser));
  }

  function clearSession() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }

  async function request(path, options = {}) {
    const { method = "GET", body, auth = false } = options;
    const headers = { "Content-Type": "application/json" };
    if (auth && token()) headers.Authorization = "Bearer " + token();

    let response;
    try {
      response = await fetch(path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      throw new Error("Cannot reach the server. Is the API running?");
    }

    let payload = null;
    const text = await response.text();
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch (err) {
        payload = { detail: text };
      }
    }

    if (!response.ok) {
      if (response.status === 401 && auth) clearSession();
      let message = "Request failed (" + response.status + ")";
      const detail = payload && payload.detail;
      if (typeof detail === "string") message = detail;
      else if (Array.isArray(detail) && detail.length) {
        message = detail.map((d) => (d.loc ? d.loc.slice(-1)[0] + ": " : "") + d.msg).join(", ");
      }
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  return { token, user, setSession, clearSession, request };
})();
