import { Field } from './ui';

export const orderTermFields = (order: any = {}): Field[] => [
  { name: 'customerPoNumber', label: 'Customer PO number', defaultValue: order.customer_po_number },
  { name: 'customerPoDate', label: 'Customer PO date', type: 'date', defaultValue: order.customer_po_date },
  { name: 'dueDate', label: 'Promised delivery date', type: 'date', required: true, defaultValue: order.due_date },
  { name: 'paymentTerms', label: 'Payment terms', required: true, defaultValue: order.payment_terms },
  { name: 'deliveryAddress', label: 'Delivery address', type: 'textarea', required: true, defaultValue: order.delivery_address },
  { name: 'specifications', label: 'Specifications', type: 'textarea', defaultValue: order.specifications },
];
