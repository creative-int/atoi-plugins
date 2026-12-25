# Decisions behind the hosted connection proof

Most claims in a hosted connection receipt rest on a public document, and the receipt names it. The rest follow from four decisions that Atoi made on 2026-09-16. They are written down here so that anyone can check a claim against them.

## 1. One address

The hosted address is `https://atoi.app/api/mcp`. This is what a person enters in a client, and the metadata names exactly this address.

## 2. One scope

The address knows one scope, `operator`. Its refusal and its metadata both name it. Its metadata does not list `offline_access`: that asks for a refresh token and gives no right to use a tool.

## 3. Two grants

The authorization server offers `authorization_code`, for signing in, and `refresh_token`, for staying signed in.

## 4. Registration for the clients that need it

A client is expected to name itself with a Client ID Metadata Document. Cursor documents that it registers itself instead, so the authorization server also has a registration endpoint.
