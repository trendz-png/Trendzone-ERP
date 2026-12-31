import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

const trim = Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export const Text = (max = 200) => applyDecorators(trim, IsString(), IsNotEmpty(), MaxLength(max));
export const Money = () => Matches(/^\d{1,11}(\.\d{1,2})?$/, { message: '$property must be a non-negative amount with up to 2 decimals' });
export const Quantity = () => Matches(/^(?!0+(\.0+)?$)\d{1,10}(\.\d{1,3})?$/, { message: '$property must be greater than zero with up to 3 decimals' });
export const Percent = () => Matches(/^(100(\.0{1,3})?|\d{1,2}(\.\d{1,3})?)$/, { message: '$property must be between 0 and 100' });
export const DateOnly = () => Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, { message: '$property must be a date (YYYY-MM-DD)' });
export const SignedQuantity = () => Matches(/^-?(?!0+(\.0+)?$)\d{1,10}(\.\d{1,3})?$/, { message: '$property must be a non-zero quantity with up to 3 decimals' });
export const NonNegativeQuantity = () => Matches(/^\d{1,10}(\.\d{1,3})?$/, { message: '$property must be zero or more, with up to 3 decimals' });
export const Cost = () => Matches(/^\d{1,10}(\.\d{1,4})?$/, { message: '$property must be a non-negative amount with up to 4 decimals' });
