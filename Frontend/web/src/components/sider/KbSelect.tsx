import { useEffect } from 'react'
import { useKb } from '../../services/kb.js'
import styles from './KbSelect.module.css'

export const KbSelect = () => {
  const kbs = useKb((state) => state.kbs)
  const selectedId = useKb((state) => state.selectedId)
  const load = useKb((state) => state.load)
  const select = useKb((state) => state.select)

  useEffect(() => {
    void load()
  }, [load])

  return (
    <label className={styles.wrap}>
      <span className={styles.label}>知识库</span>
      <select
        className={styles.select}
        value={selectedId ?? ''}
        onChange={(event) => select(event.target.value)}
        disabled={!kbs.length}
      >
        {kbs.length ? null : <option value="">暂无可用知识库</option>}
        {kbs.map((kb) => (
          <option key={kb.id} value={kb.id}>
            {kb.name}
          </option>
        ))}
      </select>
    </label>
  )
}
