import { z } from 'zod';

export const phoneNumber = z.string().regex(/^[0-9]{11}$/, 'Phone number must contain exactly 11 digits');
export const mobileNumber = z.string().regex(/^03[0-9]{9}$/, 'Enter an 11-digit mobile number starting with 03');
export const optionalPhoneNumber = z.union([phoneNumber, z.literal('').transform(() => null), z.null()]).optional();
