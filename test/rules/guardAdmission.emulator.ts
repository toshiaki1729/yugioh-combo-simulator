import { checkGuardAdmission } from '../library/guardAdmission';
import { makeDevice } from './device';

checkGuardAdmission(owner => makeDevice(owner).remote);
