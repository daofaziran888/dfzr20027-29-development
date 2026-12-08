import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import VehicleLoadView from '@/views/VehicleLoadView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    { path: '/vehicle-load', name: 'vehicle-load', component: VehicleLoadView },
    { path: '/vehicle-loading', name: 'vehicle-loading', component: VehicleLoadView },
    { path: '/loading', name: 'loading', component: VehicleLoadView },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router
