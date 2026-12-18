import client from "./client.js";
import api, { TicketyApiError as apiError } from "./api.js";

export const TicketyClient = client;
export const TicketyApi = api;
export const TicketyApiError = apiError;
