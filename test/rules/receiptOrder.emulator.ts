import { testReceiptOrder } from '../library/receiptOrder';
import { makeDevice } from './device';

testReceiptOrder(owner => makeDevice(owner).remote);
